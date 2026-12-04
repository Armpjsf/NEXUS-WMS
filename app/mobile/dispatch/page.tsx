'use client';

import { useState, useEffect, useCallback, useRef } from 'react';
import toast from 'react-hot-toast';
import { Truck, Plus, Minus, Trash2, Check, MapPin, User, PackageCheck, ScanLine, PenLine, ChevronDown, LocateFixed, Warehouse, FileText, X } from 'lucide-react';
import MobileNav from '@/components/MobileNav';
import CameraScannerModal from '@/components/CameraScannerModal';
import SignatureModal from '@/components/SignatureModal';
import { getApiUrl } from '@/lib/config';
import { errorMessage } from '@/lib/errors';
import { isCompanyFleetCarrier } from '@/lib/tms-carrier';

interface Item { sku: string; name: string; qty: number; drop: number; scanned?: boolean; override?: boolean }
interface Drop { name: string; phone: string; address: string; lat?: number | null; lng?: number | null }
interface Carrier { code: string; name: string; isDefault?: boolean }
interface Vehicle { id: string; plate: string; driverName: string; vehicleType: string }
interface CustomerOpt { id: string; name: string; phone: string; address: string; defaultCarrier?: string }
interface PickupOpt { id: string; customerId: string | null; name: string; address: string; phone: string; lat: number | null; lng: number | null; kind: 'PICKUP' | 'DROP' | 'BOTH'; isDefault: boolean }

// Full static class strings (Tailwind can't see dynamically-built class names).
const DROP_STYLES = [
  { border: 'border-sky-300/70', text: 'text-sky-700', chip: 'bg-sky-600 text-white', badge: 'bg-sky-500/12 text-sky-700 border-sky-500/25' },
  { border: 'border-emerald-300/70', text: 'text-emerald-700', chip: 'bg-emerald-600 text-white', badge: 'bg-emerald-500/12 text-emerald-700 border-emerald-500/25' },
  { border: 'border-amber-300/70', text: 'text-amber-700', chip: 'bg-amber-600 text-white', badge: 'bg-amber-500/15 text-amber-800 border-amber-500/25' },
  { border: 'border-rose-300/70', text: 'text-rose-700', chip: 'bg-rose-600 text-white', badge: 'bg-rose-500/12 text-rose-700 border-rose-500/25' },
  { border: 'border-slate-300', text: 'text-slate-700', chip: 'bg-slate-800 text-white', badge: 'bg-slate-100 text-slate-700 border-slate-200' },
];
const ds = (i: number) => DROP_STYLES[((i % 5) + 5) % 5];
const DRAFT_KEY = 'xd-dispatch-draft';

// Cross-dock dispatch: check goods at the dock and load onto a fixed company
// truck. No stock needed. Supports multiple drops (group items per drop) and
// picking the vehicle/driver; shipping auto-creates the TMS job.
export default function MobileDispatchPage() {
  const [carriers, setCarriers] = useState<Carrier[]>([]);
  const [carrier, setCarrier] = useState('รถขนส่งบริษัท (จัดส่งเอง)');
  const [vehicles, setVehicles] = useState<Vehicle[]>([]);
  const [vehicleId, setVehicleId] = useState('');
  const [customerOpts, setCustomerOpts] = useState<CustomerOpt[]>([]);
  const [pickupOpts, setPickupOpts] = useState<PickupOpt[]>([]);
  const [pickupId, setPickupId] = useState('');
  const [addingPickup, setAddingPickup] = useState(false);
  const [newPickup, setNewPickup] = useState({ name: '', address: '', lat: '', lng: '' });
  const [savingPickup, setSavingPickup] = useState(false);

  const [lastSlip, setLastSlip] = useState<{ id: string; orderNo: string } | null>(null);

  const [customer, setCustomer] = useState('');
  const [drops, setDrops] = useState<Drop[]>([{ name: '', phone: '', address: '' }]);
  const [items, setItems] = useState<Item[]>([]);
  const [name, setName] = useState('');
  const [qty, setQty] = useState('1');
  const [activeDrop, setActiveDrop] = useState(1);

  const [checked, setChecked] = useState(false);
  const [requireScanDelivery, setRequireScanDelivery] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [scanOpen, setScanOpen] = useState(false);
  const [sigTarget, setSigTarget] = useState<'' | 'customer' | 'checker'>('');
  const [customerStaffSig, setCustomerStaffSig] = useState('');
  const [checkerSig, setCheckerSig] = useState('');

  const load = useCallback(async () => {
    try {
      const [rc, rv, rcu] = await Promise.all([
        fetch(getApiUrl('/api/carriers'), { cache: 'no-store' }).then(r => r.json()).catch(() => ({})),
        fetch(getApiUrl('/api/fleet-vehicles?active=1'), { cache: 'no-store' }).then(r => r.json()).catch(() => ({})),
        fetch(getApiUrl('/api/customers'), { cache: 'no-store' }).then(r => r.json()).catch(() => ({})),
      ]);
      const cs: Carrier[] = rc.carriers || [];
      setCarriers(cs);
      const def = cs.find(c => c.isDefault) || cs.find(c => isCompanyFleetCarrier(c.name)) || cs[0];
      if (def) setCarrier(def.name);
      setVehicles(rv.vehicles || []);
      setCustomerOpts((rcu.customers || [])
        .filter((c: any) => c.status !== 'INACTIVE')
        .map((c: any) => ({ id: c.id, name: c.name, phone: c.phone || '', address: c.address || '', defaultCarrier: c.defaultCarrier || '' })));
      try {
        const rp = await fetch(getApiUrl('/api/pickup-locations'), { cache: 'no-store' }).then(r => r.json()).catch(() => ({}));
        setPickupOpts((rp.locations || [])
          .filter((p: any) => p.status !== 'INACTIVE')
          .map((p: any) => ({ id: p.id, customerId: p.customerId ?? null, name: p.name, address: p.address || '', phone: p.phone || '', lat: p.lat ?? null, lng: p.lng ?? null, kind: p.kind || 'PICKUP', isDefault: !!p.isDefault })));
      } catch { /* keep empty */ }
    } catch { /* keep defaults */ }
  }, []);
  useEffect(() => { load(); }, [load]);

  const restored = useRef(false);
  useEffect(() => {
    try {
      const raw = localStorage.getItem(DRAFT_KEY);
      if (raw) {
        const d = JSON.parse(raw);
        if (Array.isArray(d.items) && d.items.length > 0) {
          setItems(d.items);
          setDrops(Array.isArray(d.drops) && d.drops.length ? d.drops : [{ name: '', phone: '', address: '' }]);
          setCustomer(d.customer || ''); setVehicleId(d.vehicleId || ''); setActiveDrop(d.activeDrop || 1);
          setCustomerStaffSig(d.customerStaffSig || ''); setCheckerSig(d.checkerSig || '');
          toast('กู้รายการที่ค้างไว้กลับมาแล้ว', { icon: '↩️' });
        }
      }
    } catch { /* ignore */ }
    restored.current = true;
  }, []);
  useEffect(() => {
    if (!restored.current) return;
    try {
      if (items.length === 0) { localStorage.removeItem(DRAFT_KEY); return; }
      localStorage.setItem(DRAFT_KEY, JSON.stringify({ items, drops, customer, vehicleId, activeDrop, customerStaffSig, checkerSig }));
    } catch { /* ignore quota/private-mode */ }
  }, [items, drops, customer, vehicleId, activeDrop, customerStaffSig, checkerSig]);

  const isFleet = isCompanyFleetCarrier(carrier);
  const selectedVehicle = vehicles.find(v => v.id === vehicleId);
  const totalQty = items.reduce((s, i) => s + i.qty, 0);

  const selectedCustomerId = customerOpts.find(c => c.name === customer)?.id || null;
  const forCustomer = (p: PickupOpt) => !p.customerId || p.customerId === selectedCustomerId;
  const visiblePickups = pickupOpts.filter(p => forCustomer(p) && (p.kind === 'PICKUP' || p.kind === 'BOTH'));
  const dropPoints = pickupOpts.filter(p => forCustomer(p) && (p.kind === 'DROP' || p.kind === 'BOTH'));
  const selectedPickup = pickupOpts.find(p => p.id === pickupId) || null;

  const applyDropPoint = (idx: number, pointId: string) => {
    const p = dropPoints.find(x => x.id === pointId);
    if (!p) return;
    setDrops(prev => prev.map((d, i) => i === idx ? {
      ...d,
      name: p.name || d.name,
      phone: p.phone || d.phone,
      address: p.address || d.address,
      lat: p.lat ?? null,
      lng: p.lng ?? null,
    } : d));
  };

  const useGpsForNewPickup = () => {
    if (!navigator.geolocation) { toast.error('อุปกรณ์ไม่รองรับ GPS'); return; }
    const t = toast.loading('กำลังอ่านตำแหน่ง GPS...');
    navigator.geolocation.getCurrentPosition(
      pos => { setNewPickup(p => ({ ...p, lat: pos.coords.latitude.toFixed(6), lng: pos.coords.longitude.toFixed(6) })); toast.success('ได้พิกัดแล้ว', { id: t }); },
      () => toast.error('อ่าน GPS ไม่สำเร็จ — ตรวจสิทธิ์ตำแหน่ง', { id: t }),
      { enableHighAccuracy: true, timeout: 10000 },
    );
  };

  const captureGpsForDrop = (idx: number) => {
    if (!navigator.geolocation) { toast.error('อุปกรณ์ไม่รองรับ GPS'); return; }
    const t = toast.loading('กำลังอ่านตำแหน่ง GPS...');
    navigator.geolocation.getCurrentPosition(
      pos => { setDrops(prev => prev.map((d, i) => i === idx ? { ...d, lat: Number(pos.coords.latitude.toFixed(6)), lng: Number(pos.coords.longitude.toFixed(6)) } : d)); toast.success('ได้พิกัดจุดส่งแล้ว', { id: t }); },
      () => toast.error('อ่าน GPS ไม่สำเร็จ', { id: t }),
      { enableHighAccuracy: true, timeout: 10000 },
    );
  };

  const saveDropAsPoint = async (idx: number) => {
    const d = drops[idx];
    const name = (d.name || d.address).trim();
    if (!name) { toast.error('ใส่ชื่อผู้รับหรือที่อยู่ก่อน'); return; }
    const t = toast.loading('กำลังบันทึกจุดส่ง...');
    try {
      const res = await fetch(getApiUrl('/api/pickup-locations'), {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, address: d.address, phone: d.phone, lat: d.lat ?? null, lng: d.lng ?? null, kind: 'DROP', customerId: selectedCustomerId }),
      });
      const j = await res.json();
      if (!res.ok || !j.location) throw new Error(j.error || 'บันทึกไม่สำเร็จ');
      const p = j.location;
      setPickupOpts(prev => [...prev, { id: p.id, customerId: p.customerId ?? null, name: p.name, address: p.address || '', phone: p.phone || '', lat: p.lat ?? null, lng: p.lng ?? null, kind: p.kind || 'DROP', isDefault: !!p.isDefault }]);
      toast.success('บันทึกจุดส่งแล้ว — ครั้งหน้าเลือกได้เลย', { id: t });
    } catch (e) { toast.error(errorMessage(e) || 'เกิดข้อผิดพลาด', { id: t }); }
  };

  const savePickup = async () => {
    const name = newPickup.name.trim();
    if (!name) { toast.error('ใส่ชื่อจุดรับ'); return; }
    const lat = newPickup.lat.trim() ? Number(newPickup.lat) : null;
    const lng = newPickup.lng.trim() ? Number(newPickup.lng) : null;
    if ((lat != null && Number.isNaN(lat)) || (lng != null && Number.isNaN(lng))) { toast.error('พิกัดไม่ถูกต้อง'); return; }
    setSavingPickup(true);
    try {
      const res = await fetch(getApiUrl('/api/pickup-locations'), {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, address: newPickup.address.trim(), lat, lng, customerId: selectedCustomerId }),
      });
      const j = await res.json();
      if (!res.ok || !j.location) throw new Error(j.error || 'บันทึกไม่สำเร็จ');
      const p = j.location;
      setPickupOpts(prev => [...prev, { id: p.id, customerId: p.customerId ?? null, name: p.name, address: p.address || '', phone: p.phone || '', lat: p.lat ?? null, lng: p.lng ?? null, kind: p.kind || 'PICKUP', isDefault: !!p.isDefault }]);
      setPickupId(p.id);
      setAddingPickup(false);
      setNewPickup({ name: '', address: '', lat: '', lng: '' });
      toast.success('เพิ่มจุดรับแล้ว');
    } catch (e) {
      toast.error(errorMessage(e) || 'เกิดข้อผิดพลาด');
    } finally { setSavingPickup(false); }
  };

  const addOrMerge = (itemName: string, itemSku: string, addQty: number, scanned: boolean) => {
    setItems(prev => {
      const idx = prev.findIndex(i => i.drop === activeDrop && (itemSku ? i.sku === itemSku : i.name === itemName));
      if (idx >= 0) {
        const c = [...prev]; c[idx] = { ...c[idx], qty: c[idx].qty + addQty, scanned: scanned || c[idx].scanned }; return c;
      }
      return [...prev, { sku: itemSku || itemName || `XD-${Date.now().toString().slice(-6)}`, name: itemName, qty: addQty, drop: activeDrop, scanned }];
    });
    setChecked(false);
  };

  const addItem = () => {
    const n = name.trim(); const q = Number(qty);
    if (!n) { toast.error('ใส่ชื่อ/รายการของ'); return; }
    if (!q || q <= 0) { toast.error('จำนวนไม่ถูกต้อง'); return; }
    addOrMerge(n, n, q, false);
    setName(''); setQty('1');
  };
  const onScanned = (code: string) => {
    let itemName = (code || '').trim(); if (!itemName) return;
    let itemSku = '';
    if (itemName.startsWith('{')) {
      try {
        const o = JSON.parse(itemName);
        if (o && (o.name || o.sku)) { itemName = String(o.name || o.sku); itemSku = String(o.sku || o.name || ''); }
      } catch { /* not JSON — keep raw */ }
    }
    addOrMerge(itemName, itemSku, 1, true);
    toast.success(`ดรอป ${activeDrop}: ${itemName}`);
  };
  const removeItem = (i: number) => { setItems(prev => prev.filter((_, idx) => idx !== i)); setChecked(false); };
  const setItemDrop = (i: number, d: number) => setItems(prev => prev.map((it, idx) => idx === i ? { ...it, drop: d } : it));
  const bumpQty = (i: number, delta: number) => setItems(prev => prev.map((it, idx) => idx === i ? { ...it, qty: Math.max(1, it.qty + delta) } : it));
  const setQtyVal = (i: number, v: number) => setItems(prev => prev.map((it, idx) => idx === i ? { ...it, qty: Math.max(1, Math.floor(v) || 1) } : it));
  const overrideItem = (i: number) => setItems(prev => prev.map((it, idx) => idx === i ? { ...it, override: true } : it));

  const addDrop = () => { setDrops(prev => [...prev, { name: '', phone: '', address: '' }]); setActiveDrop(drops.length + 1); };
  const removeDrop = (idx: number) => {
    if (drops.length <= 1) return;
    const dropNo = idx + 1;
    setDrops(prev => prev.filter((_, i) => i !== idx));
    setItems(prev => prev.map(it => it.drop === dropNo ? { ...it, drop: 1 } : it.drop > dropNo ? { ...it, drop: it.drop - 1 } : it));
    setActiveDrop(1); setChecked(false);
  };
  const patchDrop = (idx: number, key: keyof Drop, val: string) =>
    setDrops(prev => prev.map((d, i) => i === idx
      ? { ...d, [key]: val, ...(key === 'address' ? { lat: null, lng: null } : {}) }
      : d));

  const multi = drops.length > 1;

  const dispatch = async () => {
    if (items.length === 0) { toast.error('ยังไม่มีรายการของ'); return; }
    const needConfirm = items.filter(i => !i.scanned && !i.override);
    if (needConfirm.length > 0) {
      toast.error(`มีสินค้าที่พิมพ์มือ ${needConfirm.length} รายการ — กด "ยืนยันเอง" ที่รายการนั้น หรือยิงสแกนก่อนส่ง`);
      return;
    }
    if (drops.some(d => !d.address.trim())) { toast.error('ใส่ที่อยู่ให้ครบทุกดรอป'); return; }
    if (isFleet && vehicles.length > 0 && !vehicleId) { toast.error('เลือกรถ/ทะเบียนก่อน'); return; }
    if (!customerStaffSig || !checkerSig) { toast.error('ต้องมีลายเซ็น เจ้าหน้าที่คลัง + เช็คเกอร์'); return; }
    if (!checked) { toast.error('กรุณายืนยันว่าเช็คของครบแล้ว'); return; }
    setSubmitting(true);
    const t = toast.loading('กำลังสร้างงานและส่งขึ้นรถ...');
    try {
      const branchCode = typeof window !== 'undefined'
        ? (new URLSearchParams(window.location.search).get('branchId') || '') : '';
      const destinations = drops.map((d, i) => ({ drop: i + 1, name: d.name, phone: d.phone, address: d.address, lat: d.lat ?? null, lng: d.lng ?? null }));

      const createRes = await fetch(getApiUrl('/api/orders'), {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          channel: 'CROSS_DOCK',
          customerName: customer || drops[0].name,
          phone: drops[0].phone,
          shipAddress: drops[0].address,
          carrier, items, branchCode, destinations,
          ...(selectedPickup ? {
            pickupName: selectedPickup.name,
            pickupAddress: selectedPickup.address,
            pickupLat: selectedPickup.lat,
            pickupLon: selectedPickup.lng,
          } : {}),
          vehicleType: selectedVehicle?.vehicleType || '4-Wheel',
          vehiclePlate: selectedVehicle?.plate || '',
          driverName: selectedVehicle?.driverName || '',
        }),
      });
      const created = await createRes.json();
      if (!createRes.ok || !created.order) throw new Error(created.error || 'สร้างออเดอร์ไม่สำเร็จ');

      const qcSignatures = {
        customerStaffSignature: customerStaffSig || undefined, customerStaffName: 'เจ้าหน้าที่คลัง',
        checkerSignature: checkerSig || undefined, checkerName: 'เจ้าหน้าที่เช็คเกอร์',
        signedAt: new Date().toISOString(), notes: 'Cross-dock เช็คของขึ้นรถ (คนขับยืนยันจำนวนในแอป TMS)',
      };

      const shipRes = await fetch(getApiUrl('/api/orders'), {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: created.order.id,
          status: 'SHIPPED',
          qcSignatures,
          requireScanDelivery: isFleet && requireScanDelivery ? true : undefined,
        }),
      });
      const shipped = await shipRes.json();
      if (!shipRes.ok) throw new Error(shipped.error || 'ส่งขึ้นรถไม่สำเร็จ');

      if (isFleet && !shipped.order?.tmsJobId) {
        toast.error(`⚠️ ${created.order.orderNo} ส่งขึ้นรถแล้ว แต่ส่งเข้า TMS ไม่สำเร็จ (${shipped.tmsError || shipped.order?.tmsDispatchError || 'ไม่ทราบสาเหตุ'})`, { id: t, duration: 6000 });
      } else {
        toast.success(
          `✅ ${created.order.orderNo} ส่งขึ้นรถแล้ว${selectedVehicle ? ` (${selectedVehicle.plate})` : ''}${shipped.order?.tmsJobId ? ` + เข้า TMS (${shipped.order.tmsJobId})` : ''}`,
          { id: t, duration: 5000 }
        );
      }
      setLastSlip({ id: created.order.id, orderNo: created.order.orderNo });
      setItems([]); setCustomer(''); setDrops([{ name: '', phone: '', address: '' }]);
      setActiveDrop(1); setChecked(false); setRequireScanDelivery(false); setVehicleId('');
      setCustomerStaffSig(''); setCheckerSig('');
      try { localStorage.removeItem(DRAFT_KEY); } catch { /* ignore */ }
    } catch (e) {
      toast.error(errorMessage(e) || 'เกิดข้อผิดพลาด', { id: t });
    } finally { setSubmitting(false); }
  };

  return (
    <div className="min-h-screen text-slate-900 pb-44 font-sans select-none">
      <div className="sticky top-0 z-10 bg-white/75 backdrop-blur-xl border-b border-white/85 px-4 py-3 shadow-xs">
        <div className="max-w-lg mx-auto nx-dark-accent-card px-5 py-3.5">
          <div className="flex items-center gap-2 text-emerald-300 text-xs font-bold uppercase tracking-wider">
            <Truck className="w-4 h-4" /> เช็คของขึ้นรถ (Cross-Dock)
          </div>
          <h1 className="text-xl font-black text-white mt-1 tabular-nums">
            {items.length} รายการ · {totalQty} ชิ้น{multi ? ` · ${drops.length} ดรอป` : ''}
          </h1>
        </div>
      </div>

      <div className="px-4 py-4 space-y-4 max-w-lg mx-auto">
        {/* Post-dispatch: open the QC handover slip on this phone */}
        {lastSlip && (
          <div className="nx-glass-card border-emerald-500/30 bg-emerald-500/10 p-3.5 flex items-center gap-3">
            <div className="w-10 h-10 rounded-2xl bg-emerald-500/15 text-emerald-700 border border-emerald-500/25 flex items-center justify-center shrink-0">
              <FileText className="w-5 h-5" />
            </div>
            <div className="min-w-0 flex-1">
              <div className="text-sm font-black text-emerald-900">ส่งขึ้นรถแล้ว · {lastSlip.orderNo}</div>
              <div className="text-[11px] text-emerald-700">เปิดใบตรวจรับมอบ (QC) ได้เลย</div>
            </div>
            <a
              href={`/print/qc-handover?id=${lastSlip.id}`}
              target="_blank" rel="noopener noreferrer"
              className="min-h-[40px] px-4 py-2 rounded-full bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold active:scale-95 shrink-0 flex items-center"
            >
              เปิดใบ
            </a>
            <button onClick={() => setLastSlip(null)} className="p-1.5 text-emerald-600 shrink-0"><X className="w-4 h-4" /></button>
          </div>
        )}

        {/* Vehicle */}
        <div className="nx-glass-card p-4">
          <div className="text-[11px] font-bold text-slate-500 uppercase tracking-wider mb-2">รถ / ทะเบียน + คนขับ</div>
          {vehicles.length === 0 ? (
            <p className="text-xs text-amber-700 font-semibold">ยังไม่มีรถในระบบ — ให้แอดมินเพิ่มที่เมนู “รถบริษัท (Fleet)”</p>
          ) : (
            <div className="relative">
              <select value={vehicleId} onChange={e => setVehicleId(e.target.value)}
                className="w-full min-h-[44px] appearance-none bg-white/90 border border-slate-200 rounded-2xl px-3.5 py-3 text-sm font-semibold text-slate-900 outline-none focus:border-emerald-500">
                <option value="">— เลือกรถ —</option>
                {vehicles.map(v => <option key={v.id} value={v.id}>{v.plate} · {v.driverName || 'ไม่ระบุคนขับ'} ({v.vehicleType})</option>)}
              </select>
              <ChevronDown className="w-4 h-4 text-slate-400 absolute right-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            </div>
          )}
        </div>

        {/* Overall customer */}
        <div className="nx-glass-card flex items-center gap-2.5 px-4 py-2.5">
          <User className="w-4 h-4 text-slate-400 shrink-0" />
          <input
            value={customer}
            list="dispatch-customers"
            onChange={e => {
              const v = e.target.value;
              setCustomer(v);
              const hit = customerOpts.find(c => c.name === v);
              if (hit) setDrops(prev => prev.map((d, i) => i === 0 ? {
                name: d.name || hit.name,
                phone: d.phone || hit.phone,
                address: d.address || hit.address,
              } : d));
            }}
            placeholder="ชื่อลูกค้า/งาน — เลือกจากรายชื่อหรือพิมพ์เอง (ไม่บังคับ)"
            className="w-full min-h-[40px] bg-transparent text-sm text-slate-900 outline-none placeholder:text-slate-400"
          />
          <datalist id="dispatch-customers">
            {customerOpts.map(c => <option key={c.id} value={c.name} />)}
          </datalist>
        </div>

        {/* Pickup point (origin) */}
        <div className="nx-glass-card p-4 space-y-2.5">
          <div className="flex items-center justify-between">
            <div className="text-[11px] font-bold text-slate-500 uppercase tracking-wider flex items-center gap-1.5">
              <Warehouse className="w-3.5 h-3.5 text-slate-500" /> จุดรับสินค้า (ต้นทาง)
            </div>
            <button onClick={() => setAddingPickup(v => !v)} className="px-3 py-1 rounded-full bg-sky-500/12 text-sky-700 border border-sky-500/20 text-xs font-bold active:scale-95 flex items-center gap-1">
              <Plus className="w-3.5 h-3.5" /> เพิ่มจุด
            </button>
          </div>
          <div className="relative">
            <select value={pickupId} onChange={e => setPickupId(e.target.value)}
              className="w-full min-h-[44px] appearance-none bg-white/90 border border-slate-200 rounded-2xl px-3.5 py-3 text-sm font-semibold text-slate-900 outline-none focus:border-emerald-500">
              <option value="">— ใช้คลังสาขา (ค่าเริ่มต้น) —</option>
              {visiblePickups.map(p => (
                <option key={p.id} value={p.id}>{p.name}{p.lat != null ? ' 📍' : ' (ไม่มีพิกัด)'}</option>
              ))}
            </select>
            <ChevronDown className="w-4 h-4 text-slate-400 absolute right-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          </div>
          {selectedPickup && (
            <p className="text-[11px] text-slate-500 flex items-start gap-1 tabular-nums">
              <MapPin className="w-3 h-3 mt-0.5 shrink-0" />
              {selectedPickup.address || 'ไม่มีที่อยู่'}{selectedPickup.lat != null ? ` · ${selectedPickup.lat},${selectedPickup.lng}` : ' · ยังไม่มีพิกัด'}
            </p>
          )}

          {addingPickup && (
            <div className="border-t border-slate-200/80 pt-3 space-y-2.5">
              <input value={newPickup.name} onChange={e => setNewPickup(p => ({ ...p, name: e.target.value }))} placeholder="ชื่อจุดรับ *" className="w-full min-h-[44px] bg-white/90 border border-slate-200 rounded-xl px-3 py-2 text-sm text-slate-900 outline-none focus:border-emerald-500" />
              <input value={newPickup.address} onChange={e => setNewPickup(p => ({ ...p, address: e.target.value }))} placeholder="ที่อยู่ (ไม่บังคับ)" className="w-full min-h-[44px] bg-white/90 border border-slate-200 rounded-xl px-3 py-2 text-sm text-slate-900 outline-none focus:border-emerald-500" />
              <div className="flex gap-2">
                <input value={newPickup.lat} onChange={e => setNewPickup(p => ({ ...p, lat: e.target.value }))} placeholder="lat" inputMode="decimal" className="w-1/2 min-h-[44px] bg-white/90 border border-slate-200 rounded-xl px-3 py-2 text-sm text-slate-900 tabular-nums outline-none focus:border-emerald-500" />
                <input value={newPickup.lng} onChange={e => setNewPickup(p => ({ ...p, lng: e.target.value }))} placeholder="lng" inputMode="decimal" className="w-1/2 min-h-[44px] bg-white/90 border border-slate-200 rounded-xl px-3 py-2 text-sm text-slate-900 tabular-nums outline-none focus:border-emerald-500" />
              </div>
              <div className="flex gap-2">
                <button onClick={useGpsForNewPickup} className="flex-1 min-h-[44px] flex items-center justify-center gap-1.5 bg-slate-100 text-slate-700 rounded-full py-2 text-xs font-bold active:scale-95">
                  <LocateFixed className="w-4 h-4 text-sky-600" /> ใช้ตำแหน่ง GPS
                </button>
                <button onClick={savePickup} disabled={savingPickup} className="flex-1 min-h-[44px] bg-emerald-600 hover:bg-emerald-700 text-white rounded-full py-2 text-xs font-bold active:scale-95 disabled:opacity-50">
                  {savingPickup ? 'กำลังบันทึก...' : 'บันทึกจุดรับ'}
                </button>
              </div>
              {selectedCustomerId
                ? <p className="text-[10px] text-slate-500">จะผูกกับลูกค้าที่เลือก · เลือกซ้ำได้ในงานถัดไป</p>
                : <p className="text-[10px] text-amber-700">ยังไม่ได้เลือกลูกค้า → จะบันทึกเป็นจุดกลาง (ใช้ได้ทุกลูกค้า)</p>}
            </div>
          )}
        </div>

        {/* Drops */}
        <div className="space-y-3">
          {drops.map((d, idx) => (
            <div key={idx} className={`nx-glass-card p-4 space-y-2.5 ${ds(idx).border}`}>
              <div className="flex items-center justify-between">
                <span className={`text-xs font-black ${ds(idx).text}`}>📍 ดรอป {idx + 1}{multi ? '' : ' (จุดส่ง)'}</span>
                {drops.length > 1 && <button onClick={() => removeDrop(idx)} className="p-1.5 text-slate-400 hover:text-rose-600"><Trash2 className="w-4 h-4" /></button>}
              </div>
              {dropPoints.length > 0 && (
                <div className="relative">
                  <select
                    value=""
                    onChange={e => { if (e.target.value) applyDropPoint(idx, e.target.value); }}
                    className="w-full min-h-[40px] appearance-none bg-sky-500/12 text-sky-800 rounded-xl px-3 py-2 text-xs font-bold outline-none border border-sky-500/25"
                  >
                    <option value="">📍 เลือกจุดส่งที่บันทึกไว้ (ไม่ต้องพิมพ์)</option>
                    {dropPoints.map(p => <option key={p.id} value={p.id}>{p.name}{p.lat != null ? ' 📍' : ''}</option>)}
                  </select>
                  <ChevronDown className="w-4 h-4 text-sky-600 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                </div>
              )}
              <input value={d.name} onChange={e => patchDrop(idx, 'name', e.target.value)} placeholder="ชื่อผู้รับ" className="w-full min-h-[44px] bg-white/90 border border-slate-200 rounded-xl px-3 py-2 text-sm text-slate-900 outline-none focus:border-emerald-500" />
              <input value={d.phone} onChange={e => patchDrop(idx, 'phone', e.target.value)} placeholder="เบอร์โทร" inputMode="tel" className="w-full min-h-[44px] bg-white/90 border border-slate-200 rounded-xl px-3 py-2 text-sm text-slate-900 tabular-nums outline-none focus:border-emerald-500" />
              <textarea value={d.address} onChange={e => patchDrop(idx, 'address', e.target.value)} placeholder="ที่อยู่จัดส่ง *" rows={2} className="w-full bg-white/90 border border-slate-200 rounded-xl px-3 py-2.5 text-sm text-slate-900 outline-none resize-none focus:border-emerald-500" />
              <div className="flex items-center gap-3 pt-0.5">
                <button onClick={() => captureGpsForDrop(idx)} className="flex items-center gap-1 text-[11px] font-bold text-slate-600 active:scale-95">
                  <LocateFixed className="w-3.5 h-3.5 text-sky-600" /> ปักพิกัด GPS
                </button>
                <button onClick={() => saveDropAsPoint(idx)} className="flex items-center gap-1 text-[11px] font-bold text-emerald-700 active:scale-95">
                  <Plus className="w-3.5 h-3.5" /> บันทึกเป็นจุดส่ง
                </button>
                {d.lat != null && d.lng != null && (
                  <span className="ml-auto text-[10px] px-2 py-0.5 rounded-full bg-emerald-500/12 text-emerald-700 font-bold flex items-center gap-0.5">
                    <MapPin className="w-3 h-3" /> มีพิกัด
                  </span>
                )}
              </div>
            </div>
          ))}
          <button onClick={addDrop} className="w-full min-h-[46px] flex items-center justify-center gap-2 bg-white/60 border-2 border-dashed border-slate-300 text-slate-600 rounded-full py-2.5 text-sm font-bold active:scale-[0.99]">
            <Plus className="w-4 h-4" /> เพิ่มจุดส่ง (ดรอป)
          </button>
        </div>

        {/* Item entry */}
        <div className="nx-glass-card p-4">
          <div className="flex items-center justify-between mb-2.5">
            <span className="text-[11px] font-bold text-slate-500 uppercase tracking-wider">เพิ่มของ (ไม่ต้องมีในคลัง)</span>
            <button onClick={() => setScanOpen(true)} className="min-h-[36px] px-3 py-1 rounded-full bg-slate-900 text-white flex items-center gap-1 text-xs font-bold active:scale-95">
              <ScanLine className="w-3.5 h-3.5" /> สแกนยิงของ
            </button>
          </div>
          {multi && (
            <div className="flex items-center gap-1.5 mb-2.5 overflow-x-auto">
              <span className="text-xs text-slate-500 shrink-0">ใส่ลงดรอป:</span>
              {drops.map((_, i) => (
                <button key={i} onClick={() => setActiveDrop(i + 1)} className={`px-3.5 py-1 rounded-full text-xs font-bold shrink-0 ${activeDrop === i + 1 ? ds(i).chip : 'bg-white border border-slate-200 text-slate-600'}`}>{i + 1}</button>
              ))}
            </div>
          )}
          <div className="flex gap-2">
            <input value={name} onChange={e => setName(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') addItem(); }} placeholder="ชื่อ/รายการของ หรือกดสแกน" className="flex-1 min-h-[44px] bg-white/90 border border-slate-200 rounded-2xl px-3.5 py-2.5 text-sm text-slate-900 outline-none focus:border-emerald-500" />
            <input value={qty} onChange={e => setQty(e.target.value)} type="number" inputMode="numeric" className="w-16 min-h-[44px] bg-white/90 border border-slate-200 rounded-2xl px-2 py-2.5 text-sm text-center font-bold text-slate-900 tabular-nums outline-none focus:border-emerald-500" />
            <button onClick={addItem} className="min-h-[44px] min-w-[44px] px-3.5 rounded-2xl bg-emerald-600 hover:bg-emerald-700 text-white active:scale-95 flex items-center justify-center"><Plus className="w-5 h-5" /></button>
          </div>
        </div>

        {/* Items list */}
        {items.length === 0 ? (
          <div className="nx-glass-card text-center py-8 text-slate-400">
            <PackageCheck className="w-11 h-11 mx-auto mb-2 text-slate-300" />
            <p className="text-sm font-semibold text-slate-500">ยังไม่มีรายการ</p>
          </div>
        ) : (
          <div className="space-y-2.5">
            {items.map((it, i) => (
              <div key={i} className="nx-glass-card p-3.5 flex items-center gap-3">
                {multi ? (
                  <select value={it.drop} onChange={e => setItemDrop(i, Number(e.target.value))} className={`w-12 h-9 rounded-full text-center font-bold text-sm border outline-none ${ds(it.drop - 1).badge}`}>
                    {drops.map((_, di) => <option key={di} value={di + 1}>{di + 1}</option>)}
                  </select>
                ) : <div className="w-9 h-9 rounded-full bg-sky-500/12 text-sky-700 border border-sky-500/20 flex items-center justify-center font-bold tabular-nums shrink-0">{i + 1}</div>}
                <div className="min-w-0 flex-1">
                  <div className="font-bold text-slate-900 truncate">{it.name}</div>
                  {it.scanned
                    ? <div className="text-[11px] text-emerald-700 font-semibold flex items-center gap-0.5"><Check className="w-3 h-3" />ยิงแล้ว · 1 ลาเบล = ใส่จำนวนได้</div>
                    : it.override
                      ? <div className="text-[11px] text-amber-700 font-semibold flex items-center gap-0.5"><Check className="w-3 h-3" />ยืนยันเอง (ไม่ได้ยิง)</div>
                      : <button onClick={() => overrideItem(i)} className="text-[11px] text-rose-600 font-bold underline underline-offset-2 active:scale-95">⚠ พิมพ์มือ — แตะเพื่อยืนยันเอง</button>}
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  <button onClick={() => bumpQty(i, -1)} className="w-8 h-8 rounded-full bg-slate-100 text-slate-700 flex items-center justify-center active:scale-90"><Minus className="w-3.5 h-3.5" /></button>
                  <input value={it.qty} onChange={e => setQtyVal(i, Number(e.target.value))} type="number" inputMode="numeric" className="w-11 h-8 text-center text-sm font-bold text-slate-900 tabular-nums bg-white border border-slate-200 rounded-xl outline-none" />
                  <button onClick={() => bumpQty(i, 1)} className="w-8 h-8 rounded-full bg-emerald-500/15 text-emerald-700 flex items-center justify-center active:scale-90"><Plus className="w-3.5 h-3.5" /></button>
                </div>
                <button onClick={() => removeItem(i)} className="p-1.5 text-slate-400 hover:text-rose-600 active:scale-90 shrink-0"><Trash2 className="w-4 h-4" /></button>
              </div>
            ))}
          </div>
        )}

        {/* Carrier */}
        <div className="nx-glass-card p-4">
          <div className="text-[11px] font-bold text-slate-500 uppercase tracking-wider mb-2">ขนส่ง</div>
          <select value={carrier} onChange={e => setCarrier(e.target.value)} className="w-full min-h-[44px] bg-white/90 border border-slate-200 rounded-2xl px-3.5 py-2.5 text-sm font-semibold text-slate-900 outline-none focus:border-emerald-500">
            {carriers.length === 0 && <option>{carrier}</option>}
            {carriers.map(c => <option key={c.code} value={c.name}>{c.name}</option>)}
          </select>
          {isFleet ? (
            <>
              <p className="text-xs text-emerald-700 font-semibold mt-1.5 flex items-center gap-1"><Truck className="w-3.5 h-3.5" /> รถบริษัท — สร้างงานเข้า TMS อัตโนมัติ</p>
              <label className="flex items-center gap-2 mt-2 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={requireScanDelivery}
                  onChange={e => setRequireScanDelivery(e.target.checked)}
                  className="w-4 h-4 rounded border-slate-300 text-emerald-600 focus:ring-emerald-500 shrink-0"
                />
                <span className="text-xs font-bold text-slate-800">งานนี้ติดลาเบล (บังคับคนขับสแกนตอนส่ง)</span>
              </label>
            </>
          ) : <p className="text-xs text-slate-500 mt-1.5">ขนส่งเอกชน — ไม่เข้า TMS</p>}
        </div>

        {/* Signatures */}
        {items.length > 0 && (
          <div className="nx-glass-card p-4 space-y-3">
            <div className="text-[11px] font-bold text-emerald-700 uppercase tracking-wider">ขั้น 2 · ตรวจรับจากคลังลูกค้า</div>
            <div className="grid grid-cols-2 gap-3">
              {([['customer', 'พนักงานจัดของ (ลูกค้า)', customerStaffSig], ['checker', 'เช็คเกอร์ (เรา)', checkerSig]] as const).map(([role, label, sig]) => (
                <button key={role} onClick={() => setSigTarget(role as any)} className={`min-h-[72px] rounded-2xl p-3 border flex flex-col items-center justify-center gap-1 ${sig ? 'bg-emerald-500/12 border-emerald-500/30' : 'bg-white/80 border-slate-200'}`}>
                  <PenLine className={`w-5 h-5 ${sig ? 'text-emerald-600' : 'text-slate-400'}`} />
                  <span className="text-[11px] font-bold text-slate-800 text-center leading-tight">{label}</span>
                  <span className={`text-[10px] font-bold ${sig ? 'text-emerald-700' : 'text-slate-400'}`}>{sig ? '✓ เซ็นแล้ว' : 'แตะเพื่อเซ็น'}</span>
                </button>
              ))}
            </div>
            <button onClick={() => setChecked(v => !v)} className={`w-full min-h-[48px] flex items-center gap-3 rounded-2xl p-3 border ${checked ? 'bg-emerald-500/12 border-emerald-500/30' : 'bg-white/80 border-slate-200'}`}>
              <div className={`w-6 h-6 rounded-full flex items-center justify-center shrink-0 ${checked ? 'bg-emerald-600 text-white' : 'bg-white text-slate-400 border border-slate-300'}`}>{checked && <Check className="w-4 h-4" />}</div>
              <span className="text-sm font-semibold text-left text-slate-800">เช็คของครบถ้วนตามที่ลูกค้าจัดเตรียม</span>
            </button>
          </div>
        )}

        {items.length > 0 && (
          <div className="nx-glass-card border-sky-500/25 bg-sky-500/10 p-3.5 text-xs text-sky-900 flex items-start gap-2">
            <Truck className="w-4 h-4 shrink-0 mt-0.5 text-sky-700" />
            <span>คนขับยืนยันจำนวนที่โหลดจริงในแอป TMS ตอนขึ้นของ — เช็คเกอร์ไม่ต้องรอคนขับที่นี่</span>
          </div>
        )}
      </div>

      {items.length > 0 && (
        <div className="fixed bottom-16 left-0 right-0 z-40 px-4 pb-2">
          <div className="max-w-lg mx-auto">
            <button onClick={dispatch} disabled={submitting} className="w-full min-h-[52px] flex items-center justify-center gap-2 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 active:scale-[0.99] text-white font-black rounded-full py-3.5 shadow-xl shadow-emerald-600/30 tabular-nums">
              <Truck className="w-5 h-5" />{submitting ? 'กำลังส่ง...' : `ส่งขึ้นรถ (${totalQty} ชิ้น)`}
            </button>
          </div>
        </div>
      )}

      <CameraScannerModal isOpen={scanOpen} onClose={() => setScanOpen(false)} onScan={onScanned} continuous title="สแกนยิงของขึ้นรถ" description={multi ? `กำลังใส่ลงดรอป ${activeDrop} — สแกนต่อเนื่องได้` : 'ส่องบาร์โค้ด/QR — สแกนต่อเนื่องได้'} />
      <SignatureModal isOpen={sigTarget === 'customer'} onClose={() => setSigTarget('')} docNum="ลายเซ็นพนักงานจัดของ (ลูกค้า)" onSave={async (d) => { setCustomerStaffSig(d); }} />
      <SignatureModal isOpen={sigTarget === 'checker'} onClose={() => setSigTarget('')} docNum="ลายเซ็นเช็คเกอร์" onSave={async (d) => { setCheckerSig(d); }} />
      <MobileNav />
    </div>
  );
}
