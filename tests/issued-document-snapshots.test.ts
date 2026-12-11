// Issued-document snapshots (CLAUDE.md §6.4): frozen once at issue, immutable,
// preferred over live org settings when printing.
import { describe, it, expect, vi, beforeEach } from 'vitest';

type Row = Record<string, any>;

const db = vi.hoisted(() => ({
  tables: {} as Record<string, Row[]>,
  access: [] as string[],
  insertError: {} as Record<string, { code: string; message: string } | undefined>,
}));

function builder(table: string) {
  db.access.push(table);
  const rows = (db.tables[table] ||= []);
  const filters: Array<(r: Row) => boolean> = [];
  let op: 'select' | 'insert' | 'update' | 'upsert' = 'select';
  let payload: any = null;
  const run = async () => {
    const match = (r: Row) => filters.every((f) => f(r));
    if (op === 'insert') {
      const err = db.insertError[table];
      if (err) return { data: null, error: err };
      const items = Array.isArray(payload) ? payload : [payload];
      rows.push(...items.map((i: Row) => ({ id: i.id ?? `${table}-${rows.length + 1}`, ...i })));
      return { data: items, error: null };
    }
    if (op === 'update') {
      const hit = rows.filter(match);
      hit.forEach((r) => Object.assign(r, payload));
      return { data: hit.map((r) => ({ ...r })), error: null };
    }
    return { data: rows.filter(match).map((r) => ({ ...r })), error: null };
  };
  const b: any = {
    select: vi.fn(() => b),
    insert: vi.fn((p: any) => ((op = 'insert'), (payload = p), b)),
    update: vi.fn((p: any) => ((op = 'update'), (payload = p), b)),
    eq: vi.fn((c: string, v: unknown) => (filters.push((r) => r[c] === v), b)),
    in: vi.fn((c: string, v: unknown[]) => (filters.push((r) => v.includes(r[c])), b)),
    is: vi.fn(() => b),
    order: vi.fn(() => b),
    limit: vi.fn(() => b),
    range: vi.fn(() => b),
    maybeSingle: vi.fn(async () => {
      const r = await run();
      return { data: (r.data as Row[] | null)?.[0] ?? null, error: r.error };
    }),
    single: vi.fn(async () => {
      const r = await run();
      const first = (r.data as Row[] | null)?.[0] ?? null;
      return { data: first, error: r.error || (first ? null : { message: 'Not found' }) };
    }),
    then: (res: any, rej: any) => run().then(res, rej),
  };
  return b;
}

vi.mock('@/lib/supabase', () => {
  const c = { from: (t: string) => builder(t), rpc: async () => ({ data: null, error: null }) };
  return { supabase: c, getServiceSupabase: () => c };
});
vi.mock('@/lib/orgContext', () => ({
  DEFAULT_ORG: 'org-1',
  getCurrentOrgId: vi.fn(async () => 'org-1'),
  requireCurrentOrgId: vi.fn(async () => 'org-1'),
}));
vi.mock('@/lib/tms', () => ({
  isTmsEnabled: () => false,
  createTmsDeliveryJob: vi.fn(),
  isCompanyFleetCarrier: () => false,
  appendTmsJobItems: vi.fn(),
}));
vi.mock('@/lib/stockLocations', () => ({ binConsume: vi.fn(async () => undefined) }));
vi.mock('@/lib/reservations', () => ({
  reserveForOrder: vi.fn(async () => ({ hasBackorder: false, lines: [] })),
  consumeOrderReservations: vi.fn(async () => undefined),
  releaseOrderReservations: vi.fn(async () => undefined),
}));
vi.mock('next-auth/next', () => ({ getServerSession: vi.fn(async () => ({ user: { email: 'buyer@example.test' } })) }));
vi.mock('@/lib/auth', () => ({ authOptions: {} }));
vi.mock('@/lib/auditTrail', () => ({ logAction: vi.fn(async () => undefined) }));

import {
  createDocumentSnapshot,
  resolveDocumentIssuer,
  toDocumentShellSnapshot,
  SNAPSHOT_VERSION,
} from '@/lib/documentSnapshot';
import { persistIssuedSnapshot, findIssuedSnapshot } from '@/lib/issuedSnapshots';
import { updateOrder } from '@/lib/data/orders';
import { PATCH as poPatch } from '@/app/api/po/create/route';

const ORG_ROW = {
  id: 'org-1',
  name: 'Test Org',
  legal_name: 'บริษัท ทดสอบ คลัง จำกัด',
  legal_name_en: 'Test Warehouse Co., Ltd.',
  tax_id: '0105500000009',
  tax_branch_code: '00000',
  address: '9 ถนนทดสอบ',
  branding_logo: 'https://cdn.example.test/logo.png',
  branding_color: '#123456',
  accent_color: '#654321',
  signatory_name: 'ผู้ลงนาม',
  signatory_title: 'ผู้จัดการ',
  stamp_url: 'https://cdn.example.test/stamp.png',
  bank_name: 'ธนาคารทดสอบ',
  bank_account_no: '000-0-00000-0',
};
const ORG = {
  legalName: ORG_ROW.legal_name, taxId: ORG_ROW.tax_id, address: ORG_ROW.address,
  brandingColor: '#123456', accentColor: '#654321', signatoryTitle: 'ผู้จัดการ', stampUrl: ORG_ROW.stamp_url,
  brandingLogo: ORG_ROW.branding_logo, bankAccountNo: ORG_ROW.bank_account_no,
};

beforeEach(() => {
  db.tables = { organizations: [{ ...ORG_ROW }] };
  db.access = [];
  db.insertError = {};
});

describe('createDocumentSnapshot v2', () => {
  it('freezes colors / signatory / stamp into issuer + company', () => {
    const s = createDocumentSnapshot({ tenantId: 'org-1', documentType: 'DELIVERY_NOTE', documentNo: 'ORD-1', issuerProfile: ORG });
    expect(s.snapshotVersion).toBe(SNAPSHOT_VERSION);
    expect(s.issuer).toMatchObject({ brandingColor: '#123456', signatoryTitle: 'ผู้จัดการ', stampUrl: ORG.stampUrl });
    expect(s.company).toMatchObject({ legalName: ORG.legalName, brandingColor: '#123456', bankAccountNo: ORG.bankAccountNo });
  });

  it('SETUP_REQUIRED when legal name / tax id / address missing', () => {
    expect(() => createDocumentSnapshot({ tenantId: 'o', documentType: 'X', documentNo: '1', issuerProfile: { ...ORG, taxId: '' } }))
      .toThrow(/SETUP_REQUIRED/);
  });

  it.each(['SHIPPED', 'ORDERED', 'PENDING'])('snapshot wins regardless of status (%s)', (status) => {
    const s = createDocumentSnapshot({ tenantId: 'o', documentType: 'X', documentNo: '1', issuerProfile: ORG });
    expect((resolveDocumentIssuer({ status, issued_snapshot: s }, { legalName: 'LIVE' }) as any).legalName).toBe(ORG.legalName);
  });

  it('toDocumentShellSnapshot: v2 company 1:1, v1 mapped from issuer, none → undefined', () => {
    const s = createDocumentSnapshot({ tenantId: 'o', documentType: 'X', documentNo: '1', issuerProfile: ORG, issuedAt: '2026-12-01T00:00:00.000Z' });
    expect(toDocumentShellSnapshot(s)).toMatchObject({ legalName: ORG.legalName, brandingColor: '#123456', issuedAt: '2026-12-01T00:00:00.000Z' });
    expect(toDocumentShellSnapshot({ ...s, company: undefined })).toMatchObject({ legalName: ORG.legalName, taxId: ORG.taxId });
    expect(toDocumentShellSnapshot(null)).toBeUndefined();
  });
});

describe('persistIssuedSnapshot', () => {
  const snap = (no: string, profile = ORG) =>
    createDocumentSnapshot({ tenantId: 'org-1', documentType: 'PURCHASE_ORDER', documentNo: no, issuerProfile: profile });

  it('writes once; a second issue keeps the original snapshot', async () => {
    const first = snap('PO-1');
    await persistIssuedSnapshot({ orgId: 'org-1', documentType: 'PURCHASE_ORDER', documentId: 'po-1', snapshot: first, issuedBy: 'u' });
    const second = snap('PO-1', { ...ORG, legalName: 'ชื่อใหม่' });
    const kept = await persistIssuedSnapshot({ orgId: 'org-1', documentType: 'PURCHASE_ORDER', documentId: 'po-1', snapshot: second, issuedBy: 'u' });
    expect(kept?.contentHash).toBe(first.contentHash);
    expect(db.tables.document_snapshots).toHaveLength(1);
    expect(db.tables.document_snapshots[0]).toMatchObject({ tenant_id: 'org-1', document_number: 'PO-1', snapshot_checksum: first.contentHash });
  });

  it('is scoped per org', async () => {
    await persistIssuedSnapshot({ orgId: 'org-1', documentType: 'PURCHASE_ORDER', documentId: 'po-1', snapshot: snap('PO-1'), issuedBy: 'u' });
    expect(await findIssuedSnapshot('org-2', 'PURCHASE_ORDER', 'po-1')).toBeNull();
  });

  it('missing table (migration not run) → null + logged, never throws', async () => {
    db.insertError.document_snapshots = { code: 'PGRST205', message: "Could not find the table 'public.document_snapshots'" };
    const err = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const res = await persistIssuedSnapshot({ orgId: 'org-1', documentType: 'PURCHASE_ORDER', documentId: 'po-9', snapshot: snap('PO-9'), issuedBy: 'u' });
    expect(res).toBeNull();
    expect(err).toHaveBeenCalledWith(expect.stringContaining('issued WITHOUT snapshot'));
    err.mockRestore();
  });
});

describe('PO DRAFT → ORDERED issues the PO', () => {
  const patch = (body: Row) => poPatch(new Request('http://x/api/po/create', { method: 'PATCH', body: JSON.stringify(body) }));

  it('writes a PURCHASE_ORDER snapshot', async () => {
    db.tables.purchase_orders = [{ id: 'po-1', org_id: 'org-1', status: 'DRAFT', po_number: 'PO-0001' }];
    const res = await patch({ id: 'po-1', status: 'ORDERED' });
    expect(res.status).toBe(200);
    const snap = await findIssuedSnapshot('org-1', 'PURCHASE_ORDER', 'po-1');
    expect(snap?.documentNo).toBe('PO-0001');
    expect(snap?.issuer.legalName).toBe(ORG_ROW.legal_name);
    expect(db.tables.document_snapshots[0].issued_by).toBe('buyer@example.test');
  });

  it('SETUP_REQUIRED → 400 and the PO stays DRAFT', async () => {
    db.tables.organizations[0].tax_id = '';
    db.tables.purchase_orders = [{ id: 'po-1', org_id: 'org-1', status: 'DRAFT', po_number: 'PO-0001' }];
    const res = await patch({ id: 'po-1', status: 'ORDERED' });
    expect(res.status).toBe(400);
    expect((await res.json()).code).toBe('SETUP_REQUIRED');
    expect(db.tables.purchase_orders[0].status).toBe('DRAFT');
    expect(db.tables.document_snapshots || []).toHaveLength(0);
  });

  it('CANCELLED does not issue a snapshot', async () => {
    db.tables.purchase_orders = [{ id: 'po-1', org_id: 'org-1', status: 'DRAFT', po_number: 'PO-0001' }];
    await patch({ id: 'po-1', status: 'CANCELLED' });
    expect(db.tables.document_snapshots || []).toHaveLength(0);
  });
});

describe('order → SHIPPED issues the delivery note', () => {
  const seedOrder = () => {
    db.tables.outbound_orders = [{
      id: 'ord-1', org_id: 'org-1', order_no: 'ORD-0001', status: 'PACKED',
      items_json: [{ sku: 'SKU-1', name: 'Item', qty: 1 }], notes: '', carrier: 'Other',
    }];
    db.tables.products = [{ org_id: 'org-1', sku: 'SKU-1', stock: 10, name: 'Item' }];
  };

  it('builds the snapshot BEFORE stock is deducted and persists it', async () => {
    seedOrder();
    const res = await updateOrder('ord-1', { status: 'SHIPPED' });
    expect(res?.status).toBe('SHIPPED');
    const snap = await findIssuedSnapshot('org-1', 'DELIVERY_NOTE', 'ord-1');
    expect(snap?.documentNo).toBe('ORD-0001');
    const orgRead = db.access.indexOf('organizations');
    const stockRead = db.access.indexOf('products');
    expect(orgRead).toBeGreaterThanOrEqual(0);
    expect(stockRead).toBeGreaterThan(orgRead);
  });

  it('incomplete profile does NOT block shipping (no snapshot, warning logged)', async () => {
    seedOrder();
    db.tables.organizations[0].address = '';
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const res = await updateOrder('ord-1', { status: 'SHIPPED' });
    expect(res?.status).toBe('SHIPPED');
    expect(db.tables.document_snapshots || []).toHaveLength(0);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('WITHOUT issued snapshot'));
    warn.mockRestore();
  });

  it('re-saving a shipped order keeps the first snapshot', async () => {
    seedOrder();
    await updateOrder('ord-1', { status: 'SHIPPED' });
    const first = (await findIssuedSnapshot('org-1', 'DELIVERY_NOTE', 'ord-1'))!.contentHash;
    db.tables.organizations[0].legal_name = 'ชื่อที่แก้ภายหลัง';
    await updateOrder('ord-1', { status: 'DELIVERED' });
    expect((await findIssuedSnapshot('org-1', 'DELIVERY_NOTE', 'ord-1'))!.contentHash).toBe(first);
    expect(db.tables.document_snapshots).toHaveLength(1);
  });
});
