// Outbound order backbone: NEW → PICKING → PICKED → PACKED → SHIPPED → DELIVERED.
// Stock is deducted (and OUT transactions logged) the moment an order ships.

import { supabase, getServiceSupabase } from '@/lib/supabase';
import { getCurrentOrgId, requireCurrentOrgId } from '@/lib/orgContext';
import { isTmsEnabled, createTmsDeliveryJob, isCompanyFleetCarrier, appendTmsJobItems } from '@/lib/tms';
import { binConsume } from '@/lib/stockLocations';
import { reserveForOrder, consumeOrderReservations, releaseOrderReservations } from '@/lib/reservations';
import { toBaseQty } from '@/lib/uom';
import { fetchAllRows } from '@/lib/data/fetchAll';
import { nextDocNumber } from '@/lib/docNumber';
import { AtomicEffectSchemaError } from '@/lib/errors';
import { buildOrgSnapshot, persistIssuedSnapshot, isSetupRequiredError } from '@/lib/issuedSnapshots';
import type { DocumentSnapshot } from '@/lib/documentSnapshot';

export type OrderStatus =
  | 'NEW' | 'PICKING' | 'PICKED' | 'PACKED' | 'SHIPPED' | 'DELIVERED' | 'CANCELLED';

export const ORDER_FLOW: OrderStatus[] = ['NEW', 'PICKING', 'PICKED', 'PACKED', 'SHIPPED', 'DELIVERED'];

export interface OrderLine {
  sku: string;
  name: string;
  qty: number;
  picked?: number;
  packed?: number;
  location?: string;
  price?: number;
  drop?: number; // which delivery drop this item belongs to (1-based, multi-drop)
  lotNos?: string[]; // lots this line was picked from (traceability, from lot_movements)
}

export interface DeliveryDestination {
  drop: number;
  name: string;
  phone: string;
  address: string;
  notes?: string;
  lat?: number | null;
  lng?: number | null;
}

export interface QCSignatures {
  clientSignature?: string;   // end-customer POD (captured later in TMS at delivery)
  clientName?: string;
  staffSignature?: string;
  staffName?: string;
  // Cross-dock handover signatures captured at the loading dock:
  customerStaffSignature?: string; // พนักงานจัดของ (คลังลูกค้า)
  customerStaffName?: string;
  checkerSignature?: string;       // เช็คเกอร์ (เรา)
  checkerName?: string;
  driverSignature?: string;        // คนขับ (รับโหลดขึ้นรถ)
  driverSignName?: string;
  loadedCount?: number;            // จำนวนรวมที่คนขับยืนยันโหลด
  signedAt?: string;
  notes?: string;
}

export interface OutboundOrder {
  id: string;
  orderNo: string;
  channel: string;
  refNo: string;
  customerName: string;
  phone: string;
  shipAddress: string;
  branchCode: string;
  status: OrderStatus;
  priority: string;
  items: OrderLine[];
  totalQty: number;
  totalAmount: number;
  freightCost: number;
  deliveryMode: 'DELIVERY' | 'SELF_PICKUP';
  carrier: string;
  trackingNo: string;
  boxCount: number;
  weightKg: number;
  podSignature: string;
  podPhoto: string;
  podNote: string;
  createdBy: string;
  notes: string;
  createdAt: string;
  pickedAt: string | null;
  packedAt: string | null;
  shippedAt: string | null;
  deliveredAt: string | null;
  vehicleType?: string;
  vehiclePlate?: string;
  driverName?: string;
  tmsJobId?: string;
  tmsStatus?: string;
  tmsSyncedAt?: string | null;
  tmsDispatchError?: string;
  destinations?: DeliveryDestination[];
  qcSignatures?: QCSignatures;
  // Cross-dock pickup point (chosen by the checker). Pushed to TMS as
  // Origin_Location + Pickup_Lat/Lon so the job has a real pickup pin.
  pickupName?: string;
  pickupAddress?: string;
  pickupLat?: number | null;
  pickupLon?: number | null;
  dockBay?: string;
}

export function stripQcMetaFromNotes(notes: string): string {
  if (!notes) return '';
  return notes
    .replace(/<!--DESTINATIONS:[\s\S]*?-->/g, '')
    .replace(/<!--QC_SIGS:[\s\S]*?-->/g, '')
    .replace(/<!--PICKUP:[\s\S]*?-->/g, '')
    .trim();
}

function mapOrder(r: any): OutboundOrder {
  const items: OrderLine[] = Array.isArray(r.items_json) ? r.items_json : [];
  
  // Extract TMS Job ID and status from columns or fallback from notes
  let tmsJobId = r.tms_job_id || '';
  if (!tmsJobId && r.notes) {
    const m = String(r.notes).match(/\[TMS Job:\s*([^\]]+)\]/i);
    if (m) tmsJobId = m[1].trim();
  }
  let tmsStatus = r.tms_status || '';
  if (!tmsStatus && tmsJobId) {
    tmsStatus = r.status === 'DELIVERED' ? 'Completed' : (r.status === 'SHIPPED' ? 'In Transit' : 'New');
  }

  // Extract branchCode from column or notes
  let branchCode = r.branch_code || '';
  if (!branchCode && r.notes) {
    const bm = String(r.notes).match(/\[Branch:\s*([^\]]+)\]/i);
    if (bm) branchCode = bm[1].trim();
  }

  // Extract vehicleType from column or notes
  let vehicleType = r.vehicle_type || '';
  if (!vehicleType && r.notes) {
    const vm = String(r.notes).match(/\[Vehicle:\s*([^\]]+)\]/i);
    if (vm) vehicleType = vm[1].trim();
  }
  // Assigned company vehicle (plate) + driver, from column or notes fallback.
  // Extract Dock / Staging bay from column or notes
  let dockBay = r.dock_bay || '';
  if (!dockBay && r.notes) {
    const dm = String(r.notes).match(/\[(?:Dock|Bay):\s*([^\]]+)\]/i);
    if (dm) dockBay = dm[1].trim();
  }

  let vehiclePlate = r.vehicle_plate || '';
  if (!vehiclePlate && r.notes) {
    const pm = String(r.notes).match(/\[Plate:\s*([^\]]+)\]/i);
    if (pm) vehiclePlate = pm[1].trim();
  }
  let driverName = r.driver_name || '';
  if (!driverName && r.notes) {
    const dnm = String(r.notes).match(/\[Driver:\s*([^\]]+)\]/i);
    if (dnm) driverName = dnm[1].trim();
  }

  // Extract Multi-drop destinations from column or notes tag
  let destinations: DeliveryDestination[] = [];
  if (Array.isArray(r.destinations_json) && r.destinations_json.length > 0) {
    destinations = r.destinations_json;
  } else if (r.notes) {
    const dm = String(r.notes).match(/<!--DESTINATIONS:(.*?)-->/);
    if (dm) {
      try { destinations = JSON.parse(dm[1]); } catch (_) {}
    }
  }
  if (destinations.length === 0 && r.ship_address) {
    destinations = [{
      drop: 1,
      name: r.customer_name || 'ผู้รับ',
      phone: r.phone || '',
      address: r.ship_address || '',
    }];
  }

  // Extract cross-dock pickup point from column or notes tag.
  let pickup: { name?: string; address?: string; lat?: number | null; lon?: number | null } = {};
  if (r.pickup_name || r.pickup_lat != null) {
    pickup = { name: r.pickup_name || '', address: r.pickup_address || '', lat: r.pickup_lat ?? null, lon: r.pickup_lon ?? null };
  } else if (r.notes) {
    const pm = String(r.notes).match(/<!--PICKUP:(.*?)-->/);
    if (pm) { try { pickup = JSON.parse(pm[1]); } catch (_) {} }
  }

  // Extract QC Dual Signatures from columns or notes tag
  let qcSignatures: QCSignatures | undefined = undefined;
  if (r.qc_signatures) {
    qcSignatures = typeof r.qc_signatures === 'string' ? JSON.parse(r.qc_signatures) : r.qc_signatures;
  } else if (r.notes) {
    const sm = String(r.notes).match(/<!--QC_SIGS:(.*?)-->/);
    if (sm) {
      try { qcSignatures = JSON.parse(sm[1]); } catch (_) {}
    }
  }
  if (!qcSignatures && (r.qc_client_signature || r.qc_staff_signature)) {
    qcSignatures = {
      clientSignature: r.qc_client_signature || '',
      staffSignature: r.qc_staff_signature || '',
      signedAt: r.picked_at || r.updated_at,
    };
  }

  return {
    id: r.id,
    orderNo: r.order_no,
    channel: r.channel || 'MANUAL',
    refNo: r.ref_no || '',
    customerName: r.customer_name || '',
    phone: r.phone || '',
    shipAddress: r.ship_address || '',
    branchCode,
    status: r.status || 'NEW',
    priority: r.priority || 'NORMAL',
    items,
    totalQty: Number(r.total_qty ?? 0),
    totalAmount: Number(r.total_amount ?? 0),
    freightCost: Number(r.freight_cost ?? 0),
    deliveryMode: r.delivery_mode === 'SELF_PICKUP' ? 'SELF_PICKUP' : 'DELIVERY',
    carrier: r.carrier || '',
    trackingNo: r.tracking_no || '',
    boxCount: Number(r.box_count ?? 0),
    weightKg: Number(r.weight_kg ?? 0),
    podSignature: r.pod_signature || '',
    podPhoto: r.pod_photo || '',
    podNote: r.pod_note || '',
    createdBy: r.created_by || '',
    notes: r.notes || '',
    createdAt: r.created_at,
    pickedAt: r.picked_at,
    packedAt: r.packed_at,
    shippedAt: r.shipped_at,
    deliveredAt: r.delivered_at,
    vehicleType: vehicleType || undefined,
    vehiclePlate: vehiclePlate || undefined,
    driverName: driverName || undefined,
    tmsJobId: tmsJobId || undefined,
    tmsStatus: tmsStatus || undefined,
    tmsSyncedAt: r.tms_synced_at || null,
    tmsDispatchError: r.tms_dispatch_error || undefined,
    destinations,
    qcSignatures,
    pickupName: pickup.name || undefined,
    pickupAddress: pickup.address || undefined,
    pickupLat: pickup.lat ?? null,
    pickupLon: pickup.lon ?? null,
    dockBay: dockBay || '',
  };
}

async function nextOrderNo(): Promise<string> {
  return nextDocNumber('ORD', { existing: { table: 'outbound_orders', column: 'order_no' } });
}

export async function listOrders(opts: { status?: string; limit?: number; branchCode?: string } = {}): Promise<OutboundOrder[]> {
  const orgId = await getCurrentOrgId();
  const branchCode = (opts.branchCode || '').trim().toUpperCase();
  // Page past Supabase's 1000-row cap so the whole history (incl. migrated
  // DELIVERED orders) is returned. A caller can still cap with opts.limit.
  const rows = await fetchAllRows((from, to) => {
    let q = supabase.from('outbound_orders').select('*').eq('org_id', orgId)
      .order('created_at', { ascending: false }).range(from, to);
    if (opts.status) q = q.eq('status', opts.status);
    if (branchCode && branchCode !== 'ALL') {
      if (branchCode === 'URT') {
        q = q.or('branch_code.ilike.URT,branch_code.is.null,branch_code.eq.');
      } else {
        q = q.ilike('branch_code', branchCode);
      }
    }
    return q;
  });
  const capped = opts.limit ? rows.slice(0, opts.limit) : rows;
  return capped.map(mapOrder);
}

export const getOrders = listOrders;

export async function getOrder(id: string): Promise<OutboundOrder | null> {
  const orgId = await getCurrentOrgId();
  const { data, error } = await supabase.from('outbound_orders').select('*').eq('id', id).eq('org_id', orgId).maybeSingle();
  if (error || !data) return null;
  const order = mapOrder(data);
  return attachLotNos(orgId, order);
}

// Attach the lot numbers each line was picked from (for delivery-note / receipt
// traceability). Looks up lot_movements by the order's doc references; orders
// picked before lots existed simply come back without lots.
async function attachLotNos(orgId: string, order: OutboundOrder): Promise<OutboundOrder> {
  try {
    const refs = Array.from(new Set([order.orderNo, order.refNo].filter(Boolean)));
    if (refs.length === 0 || order.items.length === 0) return order;
    const { data: moves } = await getServiceSupabase()
      .from('lot_movements').select('sku, lot_number')
      .eq('org_id', orgId).eq('direction', 'OUT').in('doc_ref', refs);
    if (!moves || moves.length === 0) return order;
    const bySku = new Map<string, Set<string>>();
    for (const m of moves) {
      if (!bySku.has(m.sku)) bySku.set(m.sku, new Set());
      if (m.lot_number) bySku.get(m.sku)!.add(m.lot_number);
    }
    order.items = order.items.map(l => bySku.has(l.sku) ? { ...l, lotNos: [...bySku.get(l.sku)!] } : l);
  } catch { /* lot_movements optional */ }
  return order;
}

// Fetch an order by its (unguessable) UUID with no org/session scoping, for
// share-by-link public documents (e.g. the QC handover slip). Uses the service
// client so it works for logged-out visitors. Exposes order data to anyone
// holding the id — only surface this through purpose-built public documents.
export async function getOrderPublic(id: string): Promise<OutboundOrder | null> {
  if (!id) return null;
  // org-scope-ok: public QC slip, gated by the unguessable order UUID
  const { data, error } = await getServiceSupabase()
    .from('outbound_orders').select('*').eq('id', id).maybeSingle();
  if (error || !data) return null;
  return mapOrder(data);
}

export async function createOrder(input: {
  channel?: string; refNo?: string; customerName?: string; phone?: string;
  shipAddress?: string; carrier?: string; vehicleType?: string; priority?: string; items: OrderLine[]; createdBy?: string; notes?: string;
  branchCode?: string;
  vehiclePlate?: string;
  driverName?: string;
  status?: OrderStatus;
  destinations?: DeliveryDestination[];
  qcSignatures?: QCSignatures;
  pickupName?: string;
  pickupAddress?: string;
  pickupLat?: number | null;
  pickupLon?: number | null;
}): Promise<OutboundOrder | null> {
  const targetStatus = input.status || 'NEW';
  const isPrePicked = targetStatus === 'PICKED';
  const orderNo = await nextOrderNo();
  const orgId = await getCurrentOrgId();

  // A4: a line may be entered in an alternate unit (e.g. 2 CARTON). Convert to
  // BASE units so reservation, picking and shipping all run on base-unit stock.
  // The original entry (uom + uomQty) is kept on the line for display.
  const items = await Promise.all((input.items || []).map(async (l: any) => {
    const baseQty = l.uom ? await toBaseQty(orgId, l.sku, Number(l.qty) || 0, l.uom) : (Number(l.qty) || 0);
    return {
      sku: l.sku, name: l.name, qty: baseQty, drop: l.drop || 1,
      picked: isPrePicked ? baseQty : 0, packed: 0, location: l.location || '', price: Number(l.price) || 0,
      ...(l.uom ? { uom: l.uom, uomQty: Number(l.qty) || 0 } : {}),
    };
  }));
  const totalQty = items.reduce((s, l) => s + l.qty, 0);
  const totalAmount = items.reduce((s, l) => s + l.qty * (l.price || 0), 0);

  const targetBranch = (input.branchCode || process.env.NEXT_PUBLIC_DEFAULT_BRANCH_CODE || '').trim();
  const vType = (input.vehicleType || '4-Wheel').trim();

  let initialNotes = input.notes || '';
  if (input.destinations && input.destinations.length > 0) {
    initialNotes = `${initialNotes} <!--DESTINATIONS:${JSON.stringify(input.destinations)}-->`.trim();
  }
  if (input.qcSignatures) {
    initialNotes = `${initialNotes} <!--QC_SIGS:${JSON.stringify(input.qcSignatures)}-->`.trim();
  }
  if ((input as any).dockBay) {
    initialNotes = `${initialNotes} [Dock: ${(input as any).dockBay.trim()}]`.trim();
  }
  if (input.pickupName || input.pickupLat != null) {
    const pickupMeta = { name: input.pickupName || '', address: input.pickupAddress || '', lat: input.pickupLat ?? null, lon: input.pickupLon ?? null };
    initialNotes = `${initialNotes} <!--PICKUP:${JSON.stringify(pickupMeta)}-->`.trim();
  }

  const insertPayload: Record<string, any> = {
    org_id: orgId,
    order_no: orderNo,
    channel: input.channel || 'MANUAL',
    ref_no: input.refNo || '',
    customer_name: input.customerName || '',
    phone: input.phone || '',
    ship_address: input.shipAddress || '',
    carrier: input.carrier || '',
    vehicle_type: vType,
    vehicle_plate: (input.vehiclePlate || '').trim() || null,
    driver_name: (input.driverName || '').trim() || null,
    status: targetStatus,
    ...(isPrePicked ? { picked_at: new Date().toISOString() } : {}),
    priority: input.priority || 'NORMAL',
    items_json: items,
    total_qty: totalQty,
    total_amount: totalAmount,
    freight_cost: Number((input as any).freightCost) || 0,
    delivery_mode: (input as any).deliveryMode === 'SELF_PICKUP' ? 'SELF_PICKUP' : 'DELIVERY',
    created_by: input.createdBy || 'System',
    notes: initialNotes,
    branch_code: targetBranch,
  };

  // Attempt insert with branch_code and vehicle_type
  let { data, error } = await supabase.from('outbound_orders').insert(insertPayload).select().single();

  // If failed (e.g. vehicle_type or branch_code column doesn't exist yet in Supabase)
  if (error || !data) {
    const plateTag = input.vehiclePlate ? ` [Plate: ${String(input.vehiclePlate).trim()}]` : '';
    const driverTag = input.driverName ? ` [Driver: ${String(input.driverName).trim()}]` : '';
    const fallbackNotes = `${initialNotes ? initialNotes + ' ' : ''}[Branch: ${targetBranch}] [Vehicle: ${vType}]${plateTag}${driverTag}`.trim();
    const fallbackPayload = { ...insertPayload };
    delete fallbackPayload.vehicle_type;
    delete fallbackPayload.branch_code;
    delete fallbackPayload.vehicle_plate;
    delete fallbackPayload.driver_name;
    delete fallbackPayload.freight_cost;
    delete fallbackPayload.delivery_mode;
    fallbackPayload.notes = fallbackNotes;

    const retryRes = await supabase.from('outbound_orders').insert(fallbackPayload).select().single();
    data = retryRes.data;
    error = retryRes.error;
  }

  if (error) {
    console.error('[orders] create error:', error);
    return null;
  }

  const order = mapOrder(data);
  if (order && order.status === 'SHIPPED') {
    await saveDeliveryNoteSnapshot(orgId, order.id, await prepareDeliveryNoteSnapshot(orgId, order), 'system');
  }
  // A1: reserve stock so two orders can't sell the same units. Off-catalog /
  // cross-dock lines carry no warehouse stock and are skipped inside. Only
  // reserve while the order hasn't already shipped/been pre-picked-out.
  if (order && targetStatus !== 'SHIPPED') {
    try {
      const r = await reserveForOrder(orgId, order.id, orderNo, items.map(l => ({ sku: l.sku, qty: l.qty })));
      if (r.hasBackorder) {
        (order as any).backorders = r.lines.filter(l => l.backorder > 0);
      }
    } catch (e) {
      console.warn('[orders] reservation failed (non-fatal):', e);
    }
  }
  return order;
}

// Delivery note = the order's issued document (CLAUDE.md §6.4). Its issuer
// snapshot is frozen when the order first reaches SHIPPED. Shipping is never
// blocked by an incomplete company profile (warehouse ops must not stop): the
// order then ships without a snapshot and the print page shows the
// "setup required" notice from DocumentShell instead.
async function prepareDeliveryNoteSnapshot(orgId: string, order: { id: string; orderNo: string }): Promise<DocumentSnapshot | null> {
  try {
    return await buildOrgSnapshot({ orgId, documentType: 'DELIVERY_NOTE', documentNo: order.orderNo });
  } catch (e) {
    if (isSetupRequiredError(e)) {
      console.warn(`[orders] ${order.orderNo} shipped WITHOUT issued snapshot: company legal profile incomplete`);
      return null;
    }
    throw e;
  }
}

async function saveDeliveryNoteSnapshot(orgId: string, orderId: string, snapshot: DocumentSnapshot | null, issuedBy: string) {
  if (!snapshot) return;
  try {
    await persistIssuedSnapshot({ orgId, documentType: 'DELIVERY_NOTE', documentId: orderId, snapshot, issuedBy });
  } catch (e) {
    // The order is already SHIPPED; a snapshot write failure must not undo that.
    console.error(`[orders] failed to persist delivery-note snapshot for ${orderId}:`, e);
  }
}

// Deduct stock + log OUT transactions for every line (called on SHIPPED).
// Double-entry immutable ledger tracking: records discrete movements per bin + lot.
async function commitStockOut(order: OutboundOrder, orgId: string) {
  const admin = getServiceSupabase();
  for (const line of order.items) {
    const { data: prod } = await admin.from('products').select('stock, name, location, price').eq('org_id', orgId).eq('sku', line.sku).maybeSingle();
    let consumeRes: any = null;
    if (prod) {
      // deduct across bins (prefers the picked line.location); products.stock reconciled inside.
      // C1: tag the lot movement with the order + customer for traceability.
      consumeRes = await binConsume(orgId, line.sku, line.qty, { preferBin: line.location, docRef: order.orderNo, party: order.customerName });
    }

    if (consumeRes && Array.isArray(consumeRes.taken) && consumeRes.taken.length > 0) {
      for (const t of consumeRes.taken) {
        if (Number(t.quantity) <= 0) continue;
        await admin.from('stock_transactions').insert({
          org_id: orgId,
          type: 'OUT',
          sku: line.sku,
          product_name: line.name || prod?.name || line.sku,
          qty: Number(t.quantity),
          unit_price: line.price || Number(prod?.price || 0),
          doc_ref: order.orderNo,
          location: t.binCode || line.location || prod?.location || '',
          batch_no: t.lotNo || null,
          user_name: order.createdBy || 'Warehouse',
          notes: t.lotNo ? `Strict FEFO deduction from lot ${t.lotNo} @ ${t.binCode}` : `Deduction from bin ${t.binCode}`,
        });
      }
      if (consumeRes.shortfall > 0) {
        await admin.from('stock_transactions').insert({
          org_id: orgId,
          type: 'OUT',
          sku: line.sku,
          product_name: line.name || prod?.name || line.sku,
          qty: Number(consumeRes.shortfall),
          unit_price: line.price || Number(prod?.price || 0),
          doc_ref: order.orderNo,
          location: 'SHORTAGE',
          user_name: order.createdBy || 'Warehouse',
          notes: `[SHORTAGE] Incomplete stock allocation: missing ${consumeRes.shortfall} units`,
        });
      }
    } else {
      await admin.from('stock_transactions').insert({
        org_id: orgId,
        type: 'OUT',
        sku: line.sku,
        product_name: line.name || prod?.name || line.sku,
        qty: line.qty,
        unit_price: line.price || Number(prod?.price || 0),
        doc_ref: order.orderNo,
        location: line.location || prod?.location || '',
        user_name: order.createdBy || 'Warehouse',
      });
    }
  }
}

const STAMP: Record<string, string> = {
  PICKED: 'picked_at', PACKED: 'packed_at', SHIPPED: 'shipped_at', DELIVERED: 'delivered_at',
};

async function setTmsDispatchError(
  orgId: string,
  orderId: string,
  dispatchError: string | null,
): Promise<void> {
  try {
    const { error } = await getServiceSupabase()
      .from('outbound_orders')
      .update({ tms_dispatch_error: dispatchError })
      .eq('id', orderId)
      .eq('org_id', orgId);
    if (error) {
      // Backward-compatible: ignore missing column before migration runs so shipping never breaks.
      console.warn('[orders] failed to update tms_dispatch_error (non-fatal):', error.message);
    }
  } catch (err) {
    console.warn('[orders] failed to update tms_dispatch_error (non-fatal):', err instanceof Error ? err.message : err);
  }
}

export async function updateOrder(
  id: string,
  patch: Partial<{
    status: OrderStatus; items: OrderLine[]; carrier: string; trackingNo: string; vehicleType: string;
    vehiclePlate: string; driverName: string; dockBay: string; sendToTms: boolean; requireScanDelivery: boolean;
    boxCount: number; weightKg: number; podSignature: string; podPhoto: string; podNote: string;
    priority: string; notes: string; tmsJobId: string; tmsStatus: string;
    destinations: DeliveryDestination[]; qcSignatures: QCSignatures;
    freightCost: number; deliveryMode: 'DELIVERY' | 'SELF_PICKUP';
    customerName: string; phone: string; shipAddress: string; refNo: string;
  }>,
): Promise<OutboundOrder | null> {
  const current = await getOrder(id);
  if (!current) return null;

  const row: Record<string, any> = { updated_at: new Date().toISOString() };
  if (patch.items) {
    row.items_json = patch.items;
    row.total_qty = patch.items.reduce((s, l) => s + (Number(l.qty) || 0), 0);
    row.total_amount = patch.items.reduce((s, l) => s + (Number(l.qty) || 0) * (Number(l.price) || 0), 0);
  }
  if (patch.carrier !== undefined) row.carrier = patch.carrier;
  if (patch.vehicleType !== undefined) row.vehicle_type = patch.vehicleType;
  if (patch.dockBay !== undefined) {
    let n = row.notes || current.notes || '';
    n = n.replace(/\[(?:Dock|Bay):\s*[^\]]+\]/gi, '').trim();
    if (patch.dockBay) {
      n = `${n} [Dock: ${patch.dockBay}]`.trim();
    }
    row.notes = n;
  }
  if (patch.vehiclePlate !== undefined) {
    row.vehicle_plate = patch.vehiclePlate;
    row.notes = `${row.notes || current.notes || ''} [Plate: ${patch.vehiclePlate}]`.trim();
  }
  if (patch.driverName !== undefined) {
    row.driver_name = patch.driverName;
    row.notes = `${row.notes || current.notes || ''} [Driver: ${patch.driverName}]`.trim();
  }
  if (patch.trackingNo !== undefined) row.tracking_no = patch.trackingNo;
  if (patch.boxCount !== undefined) row.box_count = patch.boxCount;
  if (patch.weightKg !== undefined) row.weight_kg = patch.weightKg;
  if (patch.podSignature !== undefined) row.pod_signature = patch.podSignature;
  if (patch.podPhoto !== undefined) row.pod_photo = patch.podPhoto;
  if (patch.podNote !== undefined) row.pod_note = patch.podNote;
  if (patch.priority !== undefined) row.priority = patch.priority;
  if (patch.freightCost !== undefined) row.freight_cost = Number(patch.freightCost) || 0;
  if (patch.deliveryMode !== undefined) row.delivery_mode = patch.deliveryMode === 'SELF_PICKUP' ? 'SELF_PICKUP' : 'DELIVERY';
  if (patch.customerName !== undefined) row.customer_name = patch.customerName;
  if (patch.phone !== undefined) row.phone = patch.phone;
  if (patch.shipAddress !== undefined) row.ship_address = patch.shipAddress;
  if (patch.refNo !== undefined) row.ref_no = patch.refNo;

  // Handle destinations and qcSignatures serialized cleanly inside notes
  let currentNotes = patch.notes !== undefined ? patch.notes : (current.notes || '');
  if (patch.destinations !== undefined) {
    currentNotes = currentNotes.replace(/<!--DESTINATIONS:[\s\S]*?-->/g, '').trim();
    if (patch.destinations.length > 0) {
      currentNotes = `${currentNotes} <!--DESTINATIONS:${JSON.stringify(patch.destinations)}-->`.trim();
    }
  }
  if (patch.qcSignatures !== undefined) {
    currentNotes = currentNotes.replace(/<!--QC_SIGS:[\s\S]*?-->/g, '').trim();
    currentNotes = `${currentNotes} <!--QC_SIGS:${JSON.stringify(patch.qcSignatures)}-->`.trim();
    if (patch.qcSignatures.clientSignature && !patch.podSignature) {
      row.pod_signature = patch.qcSignatures.clientSignature;
    }
  }
  if (currentNotes !== (current.notes || '') || patch.notes !== undefined || patch.destinations !== undefined || patch.qcSignatures !== undefined) {
    row.notes = currentNotes;
  }

  const nextStatus = patch.status || current.status;
  const movingToShipped = patch.status === 'SHIPPED' && current.status !== 'SHIPPED';
  if (patch.status) {
    row.status = patch.status;
    if (STAMP[patch.status]) row[STAMP[patch.status]] = new Date().toISOString();
  }

  // Deduct stock once, when the order first reaches SHIPPED.
  const orgId = await getCurrentOrgId();
  // Build the issuer snapshot BEFORE stock leaves the warehouse (persisted after the update succeeds).
  const deliveryNoteSnapshot = movingToShipped ? await prepareDeliveryNoteSnapshot(orgId, current) : null;
  if (movingToShipped) {
    const orderForShip = patch.items ? { ...current, items: patch.items } : current;
    await commitStockOut(orderForShip, orgId);
    // A1: reservations are now fulfilled — free them so they stop counting
    // against available (the stock itself was just deducted).
    await consumeOrderReservations(orgId, id).catch(() => {});
  }
  // A1: cancelling an order returns its reserved stock to available.
  if (patch.status === 'CANCELLED' && current.status !== 'CANCELLED') {
    await releaseOrderReservations(orgId, id).catch(() => {});
  }
  // When editing order lines while the order is still active, re-sync stock_reservations.
  if (patch.items !== undefined && !['SHIPPED', 'DELIVERED', 'CANCELLED'].includes(nextStatus)) {
    try {
      await releaseOrderReservations(orgId, id);
      await reserveForOrder(
        orgId,
        id,
        current.orderNo,
        patch.items.map(l => ({ sku: l.sku, qty: Number(l.qty) || 0 })),
      );
    } catch (e) {
      console.warn('[orders] reservation resync failed (non-fatal):', e);
    }
  }

  let { data, error } = await getServiceSupabase()
    .from('outbound_orders').update(row).eq('id', id).eq('org_id', orgId).select().single();
  
  if (error && error.message && error.message.includes('vehicle_type')) {
    delete row.vehicle_type;
    if (patch.vehicleType) {
      row.notes = `${row.notes || current.notes || ''} [Vehicle: ${patch.vehicleType}]`.trim();
    }
    const retry = await getServiceSupabase()
      .from('outbound_orders').update(row).eq('id', id).eq('org_id', orgId).select().single();
    data = retry.data;
    error = retry.error;
  }

  if (error) {
    console.error('[orders] update error:', error);
    return null;
  }
  const mapped = mapOrder(data);
  if (movingToShipped) await saveDeliveryNoteSnapshot(orgId, id, deliveryNoteSnapshot, 'system');

  // Hand the shipment to the TMS (ePOD) delivery system when the order reaches SHIPPED
  // or when explicitly requested, and is handled by the company's internal delivery fleet.
  const needsTmsJob = (movingToShipped || Boolean((patch as any).sendToTms) || (!mapped.tmsJobId && (patch.status === 'SHIPPED' || mapped.status === 'SHIPPED'))) &&
    isTmsEnabled() &&
    isCompanyFleetCarrier(mapped.carrier);

  if (needsTmsJob && !mapped.tmsJobId) {
    const requireScanDelivery =
      typeof (patch as any).requireScanDelivery === 'boolean'
        ? (patch as any).requireScanDelivery
        : undefined;
    let r: Awaited<ReturnType<typeof createTmsDeliveryJob>>;
    try {
      r = await createTmsDeliveryJob({ ...mapped, orgId, requireScanDelivery });
    } catch (dispatchErr) {
      // The order is already SHIPPED at this point; never fail the whole update because TMS dispatch threw.
      console.error(`[tms] dispatch threw for ${mapped.orderNo}:`, dispatchErr);
      r = {
        ok: false,
        error: 'ส่งงานเข้า TMS ไม่สำเร็จ (ระบบขัดข้อง) กรุณาตรวจสอบและส่งใหม่',
        dispatchState: 'failed',
      } as Awaited<ReturnType<typeof createTmsDeliveryJob>>;
    }
    if (r.ok && !r.skipped && r.jobId) {
      mapped.tmsJobId = r.jobId;
      mapped.tmsStatus = 'New';
      mapped.tmsDispatchError = undefined;
      console.log(`[tms] delivery job ${r.jobId} created for order ${mapped.orderNo}`);
      try {
        const updateTmsPayload: Record<string, any> = {
          tms_job_id: r.jobId,
          tms_status: 'New',
          tms_synced_at: new Date().toISOString(),
        };
        if (!mapped.trackingNo) {
          updateTmsPayload.tracking_no = r.jobId;
        }

        const { error: tmsErr } = await getServiceSupabase()
          .from('outbound_orders')
          .update(updateTmsPayload)
          .eq('id', id)
          .eq('org_id', orgId);

        if (tmsErr) {
          // Column might not exist yet: fallback to storing in notes and tracking_no
          const noteWithTms = `${mapped.notes ? mapped.notes + ' ' : ''}[TMS Job: ${r.jobId}]`.trim();
          await getServiceSupabase()
            .from('outbound_orders')
            .update({
              notes: noteWithTms,
              tracking_no: mapped.trackingNo || r.jobId,
            })
            .eq('id', id)
            .eq('org_id', orgId);
        }

        await setTmsDispatchError(orgId, id, null);

        mapped.tmsJobId = r.jobId;
        mapped.tmsStatus = 'New';
        if (!mapped.trackingNo) mapped.trackingNo = r.jobId;
      } catch (tmsSaveErr) {
        console.warn('[orders] failed to save tms_job_id:', tmsSaveErr);
      }
    } else if (!r.ok && !r.skipped && r.error) {
      mapped.tmsDispatchError = r.error;
      await setTmsDispatchError(orgId, id, r.error);
    } else if (!r.ok || r.skipped) {
      mapped.tmsDispatchError = r.error || 'ส่งงานเข้า TMS ไม่สำเร็จ';
      if (!r.skipped) {
        await setTmsDispatchError(orgId, id, mapped.tmsDispatchError);
      }
    }
  }

  return mapped;
}

// เพิ่มสินค้าเข้าออเดอร์ที่แพ็ก/ส่งงานแล้ว (ลูกค้าเพิ่มของ) — append lines,
// ตัดสต็อกของใหม่เฉพาะเมื่อ SHIPPED แล้ว, แล้วดันเข้าดรอปใน TMS ถ้ามีงานอยู่
export async function addItemsToOrder(
  id: string,
  newLines: OrderLine[],
  actor?: string
): Promise<{ ok: boolean; order?: OutboundOrder; tms?: { ok: boolean; added?: number; error?: string; skipped?: boolean }; error?: string }> {
  const orgId = await getCurrentOrgId();
  const order = await getOrder(id);
  if (!order) return { ok: false, error: 'ไม่พบออเดอร์' };
  if (order.status === 'DELIVERED' || order.status === 'CANCELLED') {
    return { ok: false, error: `เพิ่มของไม่ได้ ออเดอร์อยู่สถานะ ${order.status}` };
  }

  const addedLines: OrderLine[] = (newLines || [])
    .filter((l) => l && l.sku && Number(l.qty) > 0)
    .map((l) => ({
      sku: String(l.sku).trim(),
      name: l.name || String(l.sku).trim(),
      qty: Number(l.qty),
      price: Number(l.price || 0),
      location: l.location || '',
      drop: l.drop && Number(l.drop) > 0 ? Number(l.drop) : 1,
    }));
  if (addedLines.length === 0) return { ok: false, error: 'ไม่มีรายการสินค้าที่ถูกต้อง' };

  const admin = getServiceSupabase();
  const mergedItems = [...(order.items || []), ...addedLines];
  const totalQty = mergedItems.reduce((s, l) => s + (Number(l.qty) || 0), 0);
  const totalAmount = mergedItems.reduce((s, l) => s + (Number(l.qty) || 0) * (Number(l.price) || 0), 0);

  // 1. บันทึกรายการรวม + อัปเดตยอดรวม (total_qty/total_amount เป็นคอลัมน์แยก)
  const { error: upErr } = await admin
    .from('outbound_orders')
    .update({ items_json: mergedItems, total_qty: totalQty, total_amount: totalAmount, updated_at: new Date().toISOString() })
    .eq('id', id)
    .eq('org_id', orgId);
  if (upErr) return { ok: false, error: upErr.message };

  // 2. ตัดสต็อก OUT เฉพาะของใหม่ — เฉพาะเมื่อ SHIPPED แล้ว (ของเดิมถูกตัดตอน SHIPPED,
  //    ถ้ายังไม่ SHIPPED ของใหม่จะถูกตัดพร้อมกันตอน SHIPPED เอง กันตัดซ้ำ)
  if (order.status === 'SHIPPED') {
    for (const line of addedLines) {
      const { data: prod } = await admin
        .from('products').select('stock, name, location, price')
        .eq('org_id', orgId).eq('sku', line.sku).maybeSingle();
      // ของนอกคลัง (cross-dock / custom ที่ไม่มีใน products) = ไม่แตะสต็อก ไม่ลง OUT
      // ของขึ้นรถแบบเช็คผ่าน ไม่ได้เบิกจากคลัง จึงไม่สร้างรายการเคลื่อนไหวหลอกๆ
      if (!prod) continue;
      const consumeRes = await binConsume(orgId, line.sku, line.qty, { preferBin: line.location, docRef: order.orderNo, party: order.customerName });
      if (consumeRes && Array.isArray(consumeRes.taken) && consumeRes.taken.length > 0) {
        for (const t of consumeRes.taken) {
          if (Number(t.quantity) <= 0) continue;
          await admin.from('stock_transactions').insert({
            org_id: orgId, type: 'OUT', sku: line.sku,
            product_name: line.name || prod.name || line.sku, qty: Number(t.quantity),
            unit_price: line.price || Number(prod.price || 0),
            doc_ref: order.orderNo, location: t.binCode || line.location || prod.location || '',
            batch_no: t.lotNo || null,
            user_name: actor || order.createdBy || 'Warehouse',
            notes: t.lotNo ? `Strict FEFO deduction from lot ${t.lotNo} @ ${t.binCode}` : `Deduction from bin ${t.binCode}`,
          });
        }
      } else {
        await admin.from('stock_transactions').insert({
          org_id: orgId, type: 'OUT', sku: line.sku,
          product_name: line.name || prod.name || line.sku, qty: line.qty,
          unit_price: line.price || Number(prod.price || 0),
          doc_ref: order.orderNo, location: line.location || prod.location || '',
          user_name: actor || order.createdBy || 'Warehouse',
        });
      }
    }
  } else {
    try {
      await reserveForOrder(
        orgId,
        id,
        order.orderNo,
        addedLines.map(l => ({ sku: l.sku, qty: Number(l.qty) || 0 })),
      );
    } catch (e) {
      console.warn('[orders] addItems reservation failed (non-fatal):', e);
    }
  }

  // 3. ดันของใหม่เข้าดรอปใน TMS (ถ้ามีงานสร้างไว้แล้ว) — additive, non-fatal
  let tms;
  if (order.tmsJobId && isTmsEnabled()) {
    tms = await appendTmsJobItems(
      order.tmsJobId,
      addedLines.map((l) => ({ code: l.sku, label: l.name, qty: l.qty, drop: l.drop })),
      order.orderNo
    );
  }

  const updated = await getOrder(id);
  return { ok: true, order: updated || undefined, tms };
}

export const addOrderItems = addItemsToOrder;

// Close WMS order automatically upon receiving POD from TMS Webhook
import type { TmsIncidentItem, TmsDispatchState } from '@/lib/tms';

const COMPLETED_TMS_STATUSES = new Set([
  'Completed',
  'Delivered',
  'DELIVERED',
  'Finished',
  'Closed',
  'Verified',
  'Billed',
  'Paid',
]);

export interface TmsPodDropInput {
  drop_index?: number;
  wms_order_id?: string;
  wms_order_no?: string;
  status: string;
  signature_url?: string | null;
  photo_urls?: string[];
  receiver_name?: string | null;
  delivery_date?: string;
  has_incidents?: boolean;
  incidents?: TmsIncidentItem[];
}

export interface ApplyTmsPodResult {
  applied: string[];
  skippedIdempotent: string[];
  failed: Array<{ orderNo: string; error: string }>;
  unmappedReviewQueue: string[];
}

export interface TmsPodInboxContext {
  connectionId?: string;
  tenantId?: string;
  eventId?: string;
  inboxId?: string | null;
  workerId?: string;
  fencingToken?: number | null;
  committedReceipts?: Record<string, unknown>;
  recordTargetReceipt?: (
    targetKey: string,
    result?: unknown,
    options?: { effectType?: string; markInboxComplete?: boolean },
  ) => Promise<Record<string, unknown> | null>;
}

function isUndefinedRpcError(err: any): boolean {
  if (!err) return false;
  const code = String(err.code || '');
  const msg = String(err.message || '');
  return code === '42883' || code === 'PGRST202' || /does not exist|could not find/i.test(msg);
}

function unwrapRpcJson(data: any, fnName: string): any {
  const first = Array.isArray(data) ? data[0] : data;
  if (first && typeof first === 'object' && fnName in first) {
    return first[fnName];
  }
  return first;
}

export async function closeOrderFromTmsPod(input: {
  orgId?: string;
  orderId?: string;
  orderNo?: string;
  tmsJobId?: string;
  signatureUrl?: string | null;
  photoUrls?: string[];
  deliveryDate?: string;
  receiverName?: string | null;
  driverName?: string | null;
  vehiclePlate?: string | null;
  notes?: string;
  hasIncidents?: boolean;
  incidents?: TmsIncidentItem[];
}): Promise<{ ok: boolean; idempotent?: boolean; notFound?: boolean; order?: OutboundOrder; error?: string }> {
  const admin = getServiceSupabase();
  // org-scope-ok: when orgId is provided by verified connection/session it strictly filters by org_id; legacy callers pass unique orderNo/tmsJobId
  let query = admin.from('outbound_orders').select('*');
  if (input.orgId) {
    query = query.eq('org_id', input.orgId);
  }

  if (input.orderId) {
    query = query.eq('id', input.orderId);
  } else if (input.orderNo) {
    query = query.eq('order_no', input.orderNo);
  } else if (input.tmsJobId) {
    const safeJobId = String(input.tmsJobId).replace(/[^a-zA-Z0-9._-]/g, '');
    query = query.or(`tms_job_id.eq.${safeJobId},notes.ilike.%[TMS Job: ${safeJobId}]%,tracking_no.eq.${safeJobId}`);
  } else {
    return { ok: false, error: 'Missing orderNo or tmsJobId' };
  }

  const { data: orderRow, error: findError } = await query.maybeSingle();
  if (findError || !orderRow) {
    return { ok: false, notFound: true, error: `Order not found (${input.orderNo || input.orderId || input.tmsJobId})` };
  }

  const hasNewIncidents = Boolean(input.hasIncidents && Array.isArray(input.incidents) && input.incidents.length > 0);

  // Idempotency guard: if already DELIVERED with same TMS job, skip duplicate close & audit writes
  if (
    orderRow.status === 'DELIVERED' &&
    (!input.tmsJobId || !orderRow.tms_job_id || orderRow.tms_job_id === input.tmsJobId)
  ) {
    if (hasNewIncidents && input.incidents) {
      try {
        const { ensureRmaForDamagedOrder } = await import('@/lib/data/returns');
        const incSummaries = input.incidents
          .map(i => `${i.category || 'ปัญหาขนส่ง'}${i.description ? `: ${i.description}` : ''}`)
          .join(' | ');
        const orderItems = Array.isArray(orderRow.items_json) ? orderRow.items_json : [];
        const rmaRes = await ensureRmaForDamagedOrder({
          orderNo: orderRow.order_no,
          customerName: orderRow.customer_name,
          reason: `แจ้งชำรุด/ปัญหาขนส่ง: ${incSummaries}`,
          items: orderItems.map((it: any) => ({ sku: it.sku, name: it.name, qty: it.qty })),
          notes: `สร้างอัตโนมัติจากรายงานปัญหาคนขับ TMS (คนขับ: ${input.driverName || '-'}, ทะเบียน: ${input.vehiclePlate || '-'})`,
          orgId: orderRow.org_id,
        });
        if (rmaRes.ok && rmaRes.alreadyExists) {
          return { ok: true, idempotent: true, order: mapOrder(orderRow) };
        }
        return { ok: true, idempotent: false, order: mapOrder(orderRow) };
      } catch (e) {
        console.warn('[orders] Failed to ensure RMA on idempotent POD:', e);
      }
    }
    return { ok: true, idempotent: true, order: mapOrder(orderRow) };
  }

  const podNotesParts: string[] = [];
  if (input.receiverName) podNotesParts.push(`ผู้รับ: ${input.receiverName}`);
  if (input.driverName) podNotesParts.push(`คนขับ: ${input.driverName}`);
  if (input.vehiclePlate) podNotesParts.push(`ทะเบียน: ${input.vehiclePlate}`);
  if (input.incidents && input.incidents.length > 0) {
    const incSummaries = input.incidents
      .map(i => `${i.category || 'ปัญหาขนส่ง'}${i.description ? `: ${i.description}` : ''}`)
      .join(' | ');
    podNotesParts.push(`⚠️ แจ้งปัญหาขนส่ง/ชำรุด: ${incSummaries}`);
  }
  const podNoteStr = podNotesParts.join(' · ') || 'ส่งมอบสำเร็จผ่านระบบ TMS ePOD';

  const deliveredAt = input.deliveryDate ? new Date(input.deliveryDate).toISOString() : new Date().toISOString();
  const photoUrl = (input.photoUrls && input.photoUrls.length > 0)
    ? input.photoUrls.join(',')
    : (orderRow.pod_photo || '');

  const updateData: Record<string, any> = {
    status: 'DELIVERED',
    delivered_at: deliveredAt,
    pod_signature: input.signatureUrl || orderRow.pod_signature || '',
    pod_photo: photoUrl,
    pod_note: podNoteStr,
    tms_status: 'Completed',
    tms_synced_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  };
  if (input.driverName) updateData.driver_name = input.driverName;
  if (input.vehiclePlate) updateData.vehicle_plate = input.vehiclePlate;
  if (input.tmsJobId) updateData.tms_job_id = input.tmsJobId;

  // Try updating with tms columns
  const first = await admin
    .from('outbound_orders')
    .update(updateData)
    .eq('id', orderRow.id)
    .eq('org_id', orderRow.org_id)
    .select()
    .single();
  let updated = first.data;

  if (first.error) {
    // Fallback: strip extra columns if not yet migrated in Supabase
    delete updateData.tms_status;
    delete updateData.tms_synced_at;
    const { data: fbData, error: fbError } = await admin
      .from('outbound_orders')
      .update(updateData)
      .eq('id', orderRow.id)
      .eq('org_id', orderRow.org_id)
      .select()
      .single();

    if (fbError) {
      console.error('[orders] closeOrderFromTmsPod error:', fbError);
      return { ok: false, error: fbError.message };
    }
    updated = fbData;
  }

  // Log in Audit Trail
  try {
    await admin.from('audit_log').insert({
      org_id: orderRow.org_id,
      user_name: 'TMS ePOD Bot',
      action: 'UPDATE',
      module: 'ORDERS',
      record_id: orderRow.id,
      description: `ปิดออเดอร์อัตโนมัติ ${orderRow.order_no} เป็น DELIVERED ผ่าน TMS (คนขับ: ${input.driverName || '-'})`,
      new_values: { status: 'DELIVERED', pod_signature: input.signatureUrl ? 'มี' : 'ไม่มี', photos_count: input.photoUrls?.length || 0 },
    });
  } catch (e) {
    /* ignore audit log failure */
  }

  // Auto-create Reverse Logistics RMA / Quarantine ticket if damage was reported
  if (hasNewIncidents && input.incidents) {
    try {
      const { ensureRmaForDamagedOrder } = await import('@/lib/data/returns');
      const incSummaries = input.incidents
        .map(i => `${i.category || 'ปัญหาขนส่ง'}${i.description ? `: ${i.description}` : ''}`)
        .join(' | ');

      const orderItems = Array.isArray(orderRow.items_json) ? orderRow.items_json : [];
      await ensureRmaForDamagedOrder({
        orderNo: orderRow.order_no,
        customerName: orderRow.customer_name,
        reason: `แจ้งชำรุด/ปัญหาขนส่ง: ${incSummaries}`,
        items: orderItems.map((it: any) => ({ sku: it.sku, name: it.name, qty: it.qty })),
        notes: `สร้างอัตโนมัติจากรายงานปัญหาคนขับ TMS (คนขับ: ${input.driverName || '-'}, ทะเบียน: ${input.vehiclePlate || '-'})`,
        orgId: orderRow.org_id,
      });
    } catch (e) {
      console.warn('[orders] Failed to auto-create RMA for damaged order:', e);
    }
  }

  return { ok: true, idempotent: false, order: mapOrder(updated) };
}

/**
 * Applies TMS status, per-drop POD completions, and damage incidents to WMS outbound orders.
 * Guarantees:
 * - Per-drop completion only closes the specific drop's order (never closes Drop 2 without proof).
 * - Stale status guard prevents late 'In Transit' / 'Picked Up' webhooks from reverting DELIVERED orders.
 * - Tenant-scoped lookup: unknown orders enter unmappedReviewQueue without cross-tenant search.
 */
export async function applyTmsPodToWmsOrders(input: {
  orgId?: string;
  tmsJobId?: string;
  wmsOrderNo?: string;
  status?: string;
  isCompleted?: boolean;
  drops?: TmsPodDropInput[];
  externalEntityLinks?: Array<{ wms_order_id?: string; wms_order_no?: string; drop_index?: number; tms_job_id?: string }>;
  signatureUrl?: string | null;
  photoUrls?: string[];
  deliveryDate?: string;
  receiverName?: string | null;
  driverName?: string | null;
  vehiclePlate?: string | null;
  notes?: string;
  hasIncidents?: boolean;
  incidents?: TmsIncidentItem[];
  inboxContext?: TmsPodInboxContext;
  onAfterTargetCommit?: (info: {
    targetKey: string;
    index: number;
    total: number;
    result: Record<string, any> | null;
  }) => Promise<void> | void;
}): Promise<ApplyTmsPodResult> {
  const result: ApplyTmsPodResult = {
    applied: [],
    skippedIdempotent: [],
    failed: [],
    unmappedReviewQueue: [],
  };

  const admin = getServiceSupabase();
  const inboxCtx = input.inboxContext;
  const linksByDrop = new Map<number, { wms_order_id?: string; wms_order_no?: string }>();
  for (const l of input.externalEntityLinks || []) {
    if (l.drop_index != null) {
      linksByDrop.set(Number(l.drop_index), { wms_order_id: l.wms_order_id, wms_order_no: l.wms_order_no });
    }
  }

  const afterTargetHook =
    typeof input.onAfterTargetCommit === 'function'
      ? input.onAfterTargetCommit
      : ((globalThis as any).__NEXUS_TEST_ON_AFTER_TARGET_COMMIT as
          | ((info: { targetKey: string; index: number; total: number; result: Record<string, any> | null }) =>
              | Promise<void>
              | void)
          | undefined);

  const tryApplyAtomicTarget = async (target: {
    targetKey: string;
    orderId?: string;
    orderNo?: string;
    tmsJobId?: string;
    status: string;
    isCompleted: boolean;
    signatureUrl?: string | null;
    photoUrls?: string[];
    deliveryDate?: string;
    receiverName?: string | null;
    hasIncidents?: boolean;
    incidents?: TmsIncidentItem[];
    isLastTarget: boolean;
  }): Promise<{ handled: boolean; outcome?: Record<string, any> }> => {
    if (!inboxCtx?.eventId) {
      return { handled: false };
    }
    // Event-backed mutations must never fall back to separate writes/receipts,
    // even during a partially applied migration or a stale PostgREST schema cache.
    if (typeof admin.rpc !== 'function') throw new AtomicEffectSchemaError();
    const { data: rpcData, error: rpcErr } = await (admin as any).rpc('apply_wms_tms_pod_target_atomic', {
      p_tenant_id: inboxCtx.tenantId || input.orgId || 'default',
      p_connection_id: inboxCtx.connectionId || `conn-tms-wms-${input.orgId || inboxCtx.tenantId || 'default'}`,
      p_event_id: inboxCtx.eventId,
      p_target_key: target.targetKey,
      p_inbox_id: inboxCtx.inboxId || null,
      p_worker_id: inboxCtx.workerId || 'wms-webhook-worker',
      p_fencing_token: inboxCtx.fencingToken ?? null,
      p_order_id: target.orderId || null,
      p_order_no: target.orderNo || null,
      p_tms_job_id: target.tmsJobId || null,
      p_status: target.status || (target.isCompleted ? 'Completed' : 'In Transit'),
      p_is_completed: Boolean(target.isCompleted),
      p_signature_url: target.signatureUrl || null,
      p_photo_urls: Array.isArray(target.photoUrls) ? target.photoUrls : [],
      p_delivery_date: target.deliveryDate || null,
      p_receiver_name: target.receiverName || null,
      p_driver_name: input.driverName || null,
      p_vehicle_plate: input.vehiclePlate || null,
      p_notes: input.notes || null,
      p_has_incidents: Boolean(target.hasIncidents),
      p_incidents: Array.isArray(target.incidents) ? target.incidents : [],
      p_mark_inbox_complete: Boolean(target.isLastTarget),
      p_now: new Date().toISOString(),
    });

    if (rpcErr) {
      if (isUndefinedRpcError(rpcErr) || ['42P01', '42703', '42501', 'PGRST203', 'PGRST204'].includes(String(rpcErr.code))) {
        throw new AtomicEffectSchemaError();
      }
      throw new Error(String(rpcErr.message || 'apply_wms_tms_pod_target_atomic failed'));
    }

    const parsed = unwrapRpcJson(rpcData, 'apply_wms_tms_pod_target_atomic');
    const validResult =
      (!Array.isArray(rpcData) || rpcData.length === 1) &&
      parsed && typeof parsed === 'object' && !Array.isArray(parsed) &&
      typeof parsed.orderKey === 'string' && parsed.orderKey.trim().length > 0 &&
      ((parsed.ok === true && typeof parsed.idempotent === 'boolean' &&
        ['applied', 'skipped_idempotent'].includes(parsed.outcome)) ||
       (parsed.ok === false && parsed.notFound === true && parsed.outcome === 'not_found'));
    if (!validResult) throw new AtomicEffectSchemaError();
    return { handled: true, outcome: parsed };
  };

  const updateIntermediateForTarget = async (target: {
    targetKey: string;
    orderId?: string;
    orderNo?: string;
    tmsJobId?: string;
    status: string;
    incidents?: TmsIncidentItem[];
    hasIncidents?: boolean;
    index: number;
    total: number;
  }) => {
    const label = target.orderNo || target.orderId || target.tmsJobId || 'UNKNOWN';
    if (!input.orgId) {
      // Never resolve orders across tenants: an org scope is mandatory.
      result.unmappedReviewQueue.push(label);
      return;
    }
    if (!input.orgId && !target.orderNo && !target.orderId && !target.tmsJobId) {
      result.unmappedReviewQueue.push(label);
      return;
    }

    // org-scope-ok: strictly filtered by input.orgId when present; otherwise only matches exact order key
    let lookupQuery = admin.from('outbound_orders').select('id, org_id, order_no, status, tms_status');
    if (input.orgId) lookupQuery = lookupQuery.eq('org_id', input.orgId);
    if (target.orderId) lookupQuery = lookupQuery.eq('id', target.orderId);
    else if (target.orderNo) lookupQuery = lookupQuery.eq('order_no', target.orderNo);
    else if (target.tmsJobId) {
      const safeJobId = String(target.tmsJobId).replace(/[^a-zA-Z0-9._-]/g, '');
      lookupQuery = lookupQuery.or(`tms_job_id.eq.${safeJobId},tracking_no.eq.${safeJobId}`);
    }

    const { data: orderRow, error: lookupErr } = await lookupQuery.maybeSingle();
    if (lookupErr) {
      result.failed.push({ orderNo: label, error: lookupErr.message });
      return;
    }
    if (!orderRow) {
      result.unmappedReviewQueue.push(label);
      return;
    }

    const targetOrderKey = orderRow.order_no || orderRow.id;
    // Stale status guard: never revert an already DELIVERED order backwards
    if (String(orderRow.status || '').toUpperCase() === 'DELIVERED') {
      result.skippedIdempotent.push(targetOrderKey);
      return;
    }

    const patchData: Record<string, any> = {
      tms_status: target.status,
      tms_synced_at: new Date().toISOString(),
    };
    if (input.driverName) patchData.driver_name = input.driverName;
    if (input.vehiclePlate) patchData.vehicle_plate = input.vehiclePlate;
    if (target.hasIncidents && Array.isArray(target.incidents) && target.incidents.length > 0) {
      const incSummaries = target.incidents
        .map(i => `${i.category || 'ปัญหาขนส่ง'}${i.description ? `: ${i.description}` : ''}`)
        .join(' | ');
      patchData.pod_note = `⚠️ ตรวจพบปัญหาขนส่งระหว่างทาง: ${incSummaries}`;
    }

    const { error: upErr } = await admin
      .from('outbound_orders')
      .update(patchData)
      .eq('org_id', orderRow.org_id)
      .eq('id', orderRow.id);

    if (upErr) {
      result.failed.push({ orderNo: targetOrderKey, error: upErr.message });
      return;
    }
    await inboxCtx?.recordTargetReceipt?.(
      target.targetKey,
      { outcome: 'applied', orderKey: targetOrderKey },
      { effectType: 'wms_pod_target', markInboxComplete: target.index === target.total - 1 },
    );
    result.applied.push(targetOrderKey);
  };

  if (Array.isArray(input.drops) && input.drops.length > 0) {
    const totalDrops = input.drops.length;
    for (let idx = 0; idx < totalDrops; idx++) {
      const drop: TmsPodDropInput = input.drops[idx];
      const linked = drop.drop_index != null ? linksByDrop.get(Number(drop.drop_index)) : undefined;
      const orderId = drop.wms_order_id || linked?.wms_order_id;
      const orderNo = drop.wms_order_no || linked?.wms_order_no;
      const label = orderNo || orderId || `drop-${drop.drop_index ?? '?'}`;
      const targetKey = `drop:${drop.drop_index ?? idx + 1}:${orderNo || orderId || 'unmapped'}`;
      const isLastTarget = idx === totalDrops - 1;

      if (!orderId && !orderNo) {
        result.unmappedReviewQueue.push(label);
        continue;
      }

      const isDropCompleted = COMPLETED_TMS_STATUSES.has(drop.status);
      const dropIncidents = Array.isArray(drop.incidents) ? drop.incidents : input.incidents;
      const dropHasIncidents = drop.has_incidents ?? Boolean(dropIncidents && dropIncidents.length > 0);
      const atomicRes = await tryApplyAtomicTarget({
        targetKey,
        orderId,
        orderNo,
        tmsJobId: input.tmsJobId,
        status: drop.status,
        isCompleted: isDropCompleted,
        signatureUrl: drop.signature_url ?? input.signatureUrl,
        photoUrls: Array.isArray(drop.photo_urls) ? drop.photo_urls : input.photoUrls,
        deliveryDate: drop.delivery_date || input.deliveryDate,
        receiverName: drop.receiver_name ?? input.receiverName,
        hasIncidents: dropHasIncidents,
        incidents: dropIncidents,
        isLastTarget,
      });

      if (atomicRes.handled && atomicRes.outcome) {
        const out = atomicRes.outcome;
        if (out.notFound) {
          result.unmappedReviewQueue.push(label);
        } else if (out.ok) {
          const key = out.orderKey || label;
          if (out.idempotent || out.outcome === 'skipped_idempotent') result.skippedIdempotent.push(key);
          else result.applied.push(key);
        } else {
          result.failed.push({ orderNo: label, error: out.error || 'close_failed' });
        }
        if (typeof afterTargetHook === 'function') {
          await afterTargetHook({ targetKey, index: idx, total: totalDrops, result: out });
        }
        continue;
      }

      const priorReceipt = inboxCtx?.committedReceipts?.[targetKey] as Record<string, any> | undefined;
      if (priorReceipt) {
        const key = String(priorReceipt.orderKey || label);
        result.skippedIdempotent.push(key);
        if (isLastTarget) {
          await inboxCtx?.recordTargetReceipt?.(targetKey, priorReceipt, {
            effectType: 'wms_pod_target',
            markInboxComplete: true,
          });
        }
        if (typeof afterTargetHook === 'function') {
          await afterTargetHook({ targetKey, index: idx, total: totalDrops, result: { ...priorReceipt, idempotent: true } });
        }
        continue;
      }

      if (isDropCompleted) {
        const closeRes = await closeOrderFromTmsPod({
          orgId: input.orgId,
          orderId,
          orderNo,
          tmsJobId: input.tmsJobId,
          signatureUrl: drop.signature_url ?? input.signatureUrl,
          photoUrls: Array.isArray(drop.photo_urls) ? drop.photo_urls : input.photoUrls,
          deliveryDate: drop.delivery_date || input.deliveryDate,
          receiverName: drop.receiver_name ?? input.receiverName,
          driverName: input.driverName,
          vehiclePlate: input.vehiclePlate,
          notes: input.notes,
          hasIncidents: dropHasIncidents,
          incidents: dropIncidents,
        });
        if (closeRes.ok) {
          const key = closeRes.order?.orderNo || label;
          await inboxCtx?.recordTargetReceipt?.(
            targetKey,
            { outcome: closeRes.idempotent ? 'skipped_idempotent' : 'applied', orderKey: key },
            { effectType: 'wms_pod_target', markInboxComplete: isLastTarget },
          );
          if (closeRes.idempotent) result.skippedIdempotent.push(key);
          else result.applied.push(key);
        } else if (closeRes.notFound) {
          result.unmappedReviewQueue.push(label);
        } else {
          result.failed.push({ orderNo: label, error: closeRes.error || 'close_failed' });
        }
        if (typeof afterTargetHook === 'function') {
          await afterTargetHook({ targetKey, index: idx, total: totalDrops, result: closeRes as any });
        }
      } else {
        await updateIntermediateForTarget({
          targetKey,
          orderId,
          orderNo,
          tmsJobId: input.tmsJobId,
          status: drop.status,
          hasIncidents: drop.has_incidents,
          incidents: drop.incidents,
          index: idx,
          total: totalDrops,
        });
        if (typeof afterTargetHook === 'function') {
          await afterTargetHook({ targetKey, index: idx, total: totalDrops, result: null });
        }
      }
    }
    return result;
  }

  const isWholeJobCompleted =
    Boolean(input.isCompleted) || (input.status ? COMPLETED_TMS_STATUSES.has(input.status) : false);

  const targets: Array<{ orderId?: string; orderNo?: string }> = [];
  if (Array.isArray(input.externalEntityLinks) && input.externalEntityLinks.length > 0) {
    for (const l of input.externalEntityLinks) {
      if (l.wms_order_id || l.wms_order_no) {
        targets.push({ orderId: l.wms_order_id, orderNo: l.wms_order_no });
      }
    }
  } else if (input.wmsOrderNo) {
    for (const part of String(input.wmsOrderNo).split(',').map((s) => s.trim()).filter(Boolean)) {
      targets.push({ orderNo: part });
    }
  } else if (input.tmsJobId) {
    targets.push({});
  }

  if (targets.length === 0) {
    result.unmappedReviewQueue.push(input.tmsJobId || 'UNKNOWN');
    return result;
  }

  const totalTargets = targets.length;
  for (let idx = 0; idx < totalTargets; idx++) {
    const t = targets[idx];
    const label = t.orderNo || t.orderId || input.tmsJobId || 'UNKNOWN';
    const targetKey = `order:${t.orderNo || t.orderId || input.tmsJobId || idx + 1}`;
    const isLastTarget = idx === totalTargets - 1;

    const atomicRes = await tryApplyAtomicTarget({
      targetKey,
      orderId: t.orderId,
      orderNo: t.orderNo,
      tmsJobId: input.tmsJobId,
      status: input.status || (isWholeJobCompleted ? 'Completed' : 'In Transit'),
      isCompleted: isWholeJobCompleted,
      signatureUrl: input.signatureUrl,
      photoUrls: input.photoUrls,
      deliveryDate: input.deliveryDate,
      receiverName: input.receiverName,
      hasIncidents: input.hasIncidents,
      incidents: input.incidents,
      isLastTarget,
    });

    if (atomicRes.handled && atomicRes.outcome) {
      const out = atomicRes.outcome;
      if (out.notFound) {
        result.unmappedReviewQueue.push(label);
      } else if (out.ok) {
        const key = out.orderKey || label;
        if (out.idempotent || out.outcome === 'skipped_idempotent') result.skippedIdempotent.push(key);
        else result.applied.push(key);
      } else {
        result.failed.push({ orderNo: label, error: out.error || 'close_failed' });
      }
      if (typeof afterTargetHook === 'function') {
        await afterTargetHook({ targetKey, index: idx, total: totalTargets, result: out });
      }
      continue;
    }

    const priorReceipt = inboxCtx?.committedReceipts?.[targetKey] as Record<string, any> | undefined;
    if (priorReceipt) {
      const key = String(priorReceipt.orderKey || label);
      result.skippedIdempotent.push(key);
      if (isLastTarget) {
        await inboxCtx?.recordTargetReceipt?.(targetKey, priorReceipt, {
          effectType: 'wms_pod_target',
          markInboxComplete: true,
        });
      }
      if (typeof afterTargetHook === 'function') {
        await afterTargetHook({ targetKey, index: idx, total: totalTargets, result: { ...priorReceipt, idempotent: true } });
      }
      continue;
    }

    if (isWholeJobCompleted) {
      const closeRes = await closeOrderFromTmsPod({
        orgId: input.orgId,
        orderId: t.orderId,
        orderNo: t.orderNo,
        tmsJobId: input.tmsJobId,
        signatureUrl: input.signatureUrl,
        photoUrls: input.photoUrls,
        deliveryDate: input.deliveryDate,
        receiverName: input.receiverName,
        driverName: input.driverName,
        vehiclePlate: input.vehiclePlate,
        notes: input.notes,
        hasIncidents: input.hasIncidents,
        incidents: input.incidents,
      });
      if (closeRes.ok) {
        const key = closeRes.order?.orderNo || label;
        await inboxCtx?.recordTargetReceipt?.(
          targetKey,
          { outcome: closeRes.idempotent ? 'skipped_idempotent' : 'applied', orderKey: key },
          { effectType: 'wms_pod_target', markInboxComplete: isLastTarget },
        );
        if (closeRes.idempotent) result.skippedIdempotent.push(key);
        else result.applied.push(key);
      } else if (closeRes.notFound) {
        result.unmappedReviewQueue.push(label);
      } else {
        result.failed.push({ orderNo: label, error: closeRes.error || 'close_failed' });
      }
      if (typeof afterTargetHook === 'function') {
        await afterTargetHook({ targetKey, index: idx, total: totalTargets, result: closeRes as any });
      }
    } else {
      await updateIntermediateForTarget({
        targetKey,
        orderId: t.orderId,
        orderNo: t.orderNo,
        tmsJobId: input.tmsJobId,
        status: input.status || 'In Transit',
        hasIncidents: input.hasIncidents,
        incidents: input.incidents,
        index: idx,
        total: totalTargets,
      });
      if (typeof afterTargetHook === 'function') {
        await afterTargetHook({ targetKey, index: idx, total: totalTargets, result: null });
      }
    }
  }

  return result;
}

// On-demand status sync with TMS
export async function syncOrderWithTms(orderId: string): Promise<{ ok: boolean; order?: OutboundOrder; message?: string }> {
  const current = await getOrder(orderId);
  if (!current) return { ok: false, message: 'Order not found' };

  const targetJobId = current.tmsJobId || (current.trackingNo.startsWith('JOB-') ? current.trackingNo : undefined);
  const { fetchTmsJobStatus } = await import('@/lib/tms');
  const tmsRes = await fetchTmsJobStatus({ jobId: targetJobId, orderNo: current.orderNo });

  if (!tmsRes.ok || !tmsRes.job) {
    return { ok: false, message: tmsRes.error || 'TMS Job not found' };
  }

  const job = tmsRes.job;

  // Combine delivery photos with incident photos if any
  const combinedPhotos = [...(job.photoUrls || [])];
  if (job.incidents) {
    for (const inc of job.incidents) {
      if (inc.image_url && !combinedPhotos.includes(inc.image_url)) {
        combinedPhotos.push(inc.image_url);
      }
    }
  }

  // If completed in TMS, auto-close WMS order with full POD
  if (job.isCompleted) {
    const closeRes = await closeOrderFromTmsPod({
      orderNo: current.orderNo,
      tmsJobId: job.jobId,
      signatureUrl: job.signatureUrl,
      photoUrls: combinedPhotos,
      deliveryDate: job.deliveryDate,
      receiverName: job.receiverName,
      driverName: job.driverName,
      vehiclePlate: job.vehiclePlate,
      hasIncidents: job.hasIncidents,
      incidents: job.incidents,
    });
    if (closeRes.ok && closeRes.order) {
      return {
        ok: true,
        order: closeRes.order,
        message: job.hasIncidents
          ? `อัปเดตเป็นจัดส่งสำเร็จ แต่ตรวจพบการแจ้งปัญหาขนส่ง (${job.incidents?.length || 1} รายการ)`
          : 'อัปเดตเป็นจัดส่งสำเร็จ (DELIVERED) พร้อมหลักฐาน POD เรียบร้อย'
      };
    }
  }

  // Update status and tracking info
  const patch: any = {
    tms_status: job.status,
    tms_job_id: job.jobId,
    tms_synced_at: new Date().toISOString(),
  };
  if (job.driverName) patch.driver_name = job.driverName;
  if (job.vehiclePlate) patch.vehicle_plate = job.vehiclePlate;

  if (job.hasIncidents && job.incidents && job.incidents.length > 0) {
    const incSummaries = job.incidents
      .map(i => `${i.category || 'ปัญหาขนส่ง'}${i.description ? `: ${i.description}` : ''}`)
      .join(' | ');
    patch.pod_note = `⚠️ ตรวจพบปัญหาขนส่งระหว่างทาง: ${incSummaries}`;
  }

  // Try saving tms_status to db
  try {
    const admin = getServiceSupabase();
    // org-scope-ok: current.id is the order just pushed to TMS
    await admin.from('outbound_orders').update(patch).eq('id', current.id);
  } catch {
    /* ignore */
  }

  const refreshed = await getOrder(orderId);
  return { ok: true, order: refreshed || current, message: `สถานะ TMS ล่าสุด: ${job.status}` };
}

// Orders still awaiting pick/pack — feeds Wave Picking's "load pending orders".
export async function getPendingFulfillment(): Promise<{ pending_tasks: any[] }> {
  const orgId = await getCurrentOrgId();
  const { data, error } = await supabase
    .from('outbound_orders')
    .select('order_no, items_json, status, priority')
    .eq('org_id', orgId)
    .in('status', ['NEW', 'PICKING'])
    .order('created_at', { ascending: true });

  if (error) {
    console.error('[orders] fulfillment error:', error);
    return { pending_tasks: [] };
  }

  const tasks: any[] = [];
  for (const o of data || []) {
    const items: OrderLine[] = Array.isArray(o.items_json) ? o.items_json : [];
    for (const l of items) {
      const remaining = (Number(l.qty) || 0) - (Number(l.picked) || 0);
      if (remaining > 0) {
        tasks.push({ item_name: l.name || l.sku, sku: l.sku, amount: remaining, qty: remaining, order_no: o.order_no, doc_ref: o.order_no });
      }
    }
  }
  return { pending_tasks: tasks };
}

const ELIGIBLE_TRIP_STATUSES = new Set(['PENDING', 'PICKING', 'PACKED', 'READY_TO_SHIP']);

// Consolidates multiple WMS orders into a single delivery trip (Multi-Drop Manifest)
// Works 100% standalone for paper/WMS run sheets, and handshakes with TMS if enabled.
export async function createDeliveryTrip(input: {
  orderIds: string[];
  tripId?: string;
  driverName?: string;
  vehiclePlate?: string;
  vehicleType?: string;
  dockBay?: string;
  sendToTms?: boolean;
  orgId?: string;
  allowedBranches?: string[];
}): Promise<{
  ok: boolean;
  tripId?: string;
  orderCount?: number;
  trackingUrl?: string;
  dispatchState?: TmsDispatchState;
  queuedOutboxEventId?: string;
  error?: string;
}> {
  if (!Array.isArray(input.orderIds) || input.orderIds.length === 0) {
    return { ok: false, error: 'กรุณาเลือกออเดอร์อย่างน้อย 1 รายการ' };
  }

  let orgId = (input.orgId || '').trim();
  if (!orgId) {
    try {
      orgId = await requireCurrentOrgId();
    } catch (err: any) {
      return { ok: false, error: err?.message || 'Unauthorized: Organization context is required' };
    }
  }

  const normalizedInputIds = input.orderIds.map((id) => String(id).trim()).filter(Boolean);
  const uniqueIds = Array.from(new Set(normalizedInputIds));
  if (uniqueIds.length === 0 || uniqueIds.length !== input.orderIds.length) {
    return { ok: false, error: 'รายการออเดอร์ซ้ำหรือไม่ถูกต้อง' };
  }

  const admin = getServiceSupabase();
  const { data: rows, error: fetchErr } = await admin
    .from('outbound_orders')
    .select('*')
    .eq('org_id', orgId)
    .in('id', uniqueIds);

  if (fetchErr || !rows || rows.length !== uniqueIds.length) {
    return {
      ok: false,
      error: 'พบออเดอร์ที่ไม่อยู่ในสิทธิ์ขององค์กรหรือไม่พบในระบบ (ปฏิเสธการทำงานแบบบางส่วน)',
    };
  }

  // Branch consistency & authorization check
  const branchCodes = Array.from(
    new Set(rows.map((r: any) => String(r.branch_code || '').trim()))
  );
  if (branchCodes.length > 1) {
    return { ok: false, error: 'ไม่สามารถรวมออเดอร์ข้ามสาขาในทริปเดียวกันได้' };
  }
  const tripBranch = branchCodes[0] || '';
  if (
    Array.isArray(input.allowedBranches) &&
    input.allowedBranches.length > 0 &&
    !input.allowedBranches.includes('*')
  ) {
    if (!tripBranch || !input.allowedBranches.includes(tripBranch)) {
      return { ok: false, error: 'ไม่มีสิทธิ์จัดทริปสำหรับสาขานี้' };
    }
  }

  // Status eligibility check
  for (const row of rows as any[]) {
    const status = String(row.status || '').trim().toUpperCase();
    if (!ELIGIBLE_TRIP_STATUSES.has(status)) {
      return {
        ok: false,
        error: `ออเดอร์ ${row.order_no || row.id} อยู่ในสถานะ ${row.status} ไม่สามารถจัดทริปได้`,
      };
    }
  }

  // Generate Trip ID if not provided: TRIP-YYMMDD-NNN
  const now = new Date();
  const dateStr = now.toISOString().slice(2, 10).replace(/-/g, '');
  const randNum = String(Math.floor(100 + Math.random() * 900));
  const tripId = input.tripId?.trim() || `TRIP-${dateStr}-${randNum}`;

  const mappedOrders = rows.map(mapOrder);
  const totalDrops = mappedOrders.length;

  // Preserve original snapshots for rollback on partial DB failure
  const updatedSnapshots: Array<Record<string, any>> = [];

  // 1. Update each order in WMS with Trip and Drop sequence metadata (scoped by org_id)
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i] as Record<string, any>;
    const priorSnapshot = { ...row };
    const dropIndex = i + 1;
    const existingNotes = String(row.notes || '');
    const cleanNotes = existingNotes.replace(/\[Trip:.*?\]/g, '').replace(/\[Drop:.*?\]/g, '').trim();
    const updatedNotes = `${cleanNotes} [Trip: ${tripId}] [Drop: ${dropIndex}/${totalDrops}]`.trim();

    const updatePatch: Record<string, any> = {
      status: 'SHIPPED',
      shipped_at: now.toISOString(),
      tms_job_id: tripId,
      tms_status: 'In Transit',
      tms_synced_at: now.toISOString(),
      notes: updatedNotes,
      updated_at: now.toISOString(),
    };
    if (input.driverName) updatePatch.driver_name = input.driverName;
    if (input.vehiclePlate) updatePatch.vehicle_plate = input.vehiclePlate;
    if (input.vehicleType) updatePatch.vehicle_type = input.vehicleType;
    if (input.dockBay) updatePatch.dock_bay = input.dockBay;

    const { data: updatedRow, error: updateErr } = await admin
      .from('outbound_orders')
      .update(updatePatch)
      .eq('id', row.id)
      .eq('org_id', orgId)
      .select('*')
      .maybeSingle();

    if (updateErr || !updatedRow) {
      // Roll back previously updated rows within this org
      for (const prev of updatedSnapshots) {
        await admin
          .from('outbound_orders')
          .update({
            status: prev.status ?? null,
            shipped_at: prev.shipped_at ?? null,
            tms_job_id: prev.tms_job_id ?? null,
            tms_status: prev.tms_status ?? null,
            tms_synced_at: prev.tms_synced_at ?? null,
            notes: prev.notes ?? null,
            driver_name: prev.driver_name ?? null,
            vehicle_plate: prev.vehicle_plate ?? null,
            vehicle_type: prev.vehicle_type ?? null,
            dock_bay: prev.dock_bay ?? null,
            updated_at: prev.updated_at ?? null,
          })
          .eq('id', prev.id)
          .eq('org_id', orgId);
      }
      return {
        ok: false,
        error: updateErr?.message || `อัปเดตออเดอร์ ${row.order_no || row.id} ไม่สำเร็จ`,
      };
    }

    updatedSnapshots.push(priorSnapshot);
  }

  // 2. If Send to TMS is requested and enabled, create consolidated multi-drop in TMS
  let tmsTrackingUrl: string | undefined;
  let dispatchState: TmsDispatchState = input.sendToTms === false ? 'disconnected' : 'pending';
  let queuedOutboxEventId: string | undefined;
  if (input.sendToTms !== false) {
    try {
      const { createTmsConsolidatedTripJob } = await import('@/lib/tms');
      const tmsRes = await createTmsConsolidatedTripJob({
        tripId,
        orgId,
        driverName: input.driverName,
        vehiclePlate: input.vehiclePlate,
        vehicleType: input.vehicleType,
        branchCode: tripBranch || (process.env.NEXT_PUBLIC_DEFAULT_BRANCH_CODE || '').trim() || undefined,
        orders: mappedOrders,
      });
      if (tmsRes.dispatchState) {
        dispatchState = tmsRes.dispatchState;
      } else {
        dispatchState = tmsRes.skipped ? 'disconnected' : tmsRes.ok ? 'accepted' : 'failed';
      }
      if (tmsRes.queuedOutboxEventId) {
        queuedOutboxEventId = tmsRes.queuedOutboxEventId;
      }
      if (tmsRes.ok && tmsRes.trackingUrl) {
        tmsTrackingUrl = tmsRes.trackingUrl;
      }
    } catch (tmsErr) {
      dispatchState = 'failed';
      console.warn('[orders] createDeliveryTrip TMS dispatch warning:', tmsErr);
    }
  }

  return {
    ok: true,
    tripId,
    orderCount: rows.length,
    trackingUrl: tmsTrackingUrl,
    dispatchState,
    queuedOutboxEventId,
  };
}
