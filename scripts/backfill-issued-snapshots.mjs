#!/usr/bin/env node
// =====================================================================
// Backfill document_snapshots for documents issued BEFORE the snapshot system
// (CLAUDE.md §6.4). Per organization (multi-tenant): each org's own profile.
//
// ⚠️ The snapshot is the org profile AS OF TODAY, not as it was when the document
//    was issued → every row is tagged snapshotSource='backfill' + backfilledAt.
//    Fix the company profile in Settings first (no placeholder values).
//
// Requires sql/migrations/012_issued_document_snapshots.sql.
//
//   node scripts/backfill-issued-snapshots.mjs                 # dry-run (default)
//   node scripts/backfill-issued-snapshots.mjs --commit        # write
//   node scripts/backfill-issued-snapshots.mjs --org=<uuid>    # one org only
//
// Issued = DELIVERY_NOTE: outbound_orders SHIPPED/DELIVERED
//          PURCHASE_ORDER: purchase_orders ORDERED/RECEIVED
//          COD_RECEIPT: REC-… receipt numbers found in outbound_orders.notes
// Idempotent: insert … on conflict do nothing (UNIQUE tenant/type/id).
// Orgs whose legal profile is incomplete are SKIPPED and listed.
// =====================================================================
import fs from 'node:fs';
import { createClient } from '@supabase/supabase-js';
import { createDocumentSnapshot, ORG_SNAPSHOT_FIELDS } from '../lib/documentSnapshot.ts';

const COMMIT = process.argv.includes('--commit');
const onlyOrg = process.argv.find((a) => a.startsWith('--org='))?.split('=')[1];

const env = { ...process.env };
if (fs.existsSync('.env.local')) {
  for (const l of fs.readFileSync('.env.local', 'utf8').split(/\r?\n/)) {
    const m = l.match(/^([A-Z0-9_]+)=(.*)$/);
    if (m && !env[m[1]]) env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
}
if (!env.NEXT_PUBLIC_SUPABASE_URL || !env.SUPABASE_SERVICE_ROLE_KEY) {
  console.error('ต้องมี NEXT_PUBLIC_SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY');
  process.exit(1);
}
const sb = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY);

// Mirror of mapOrg() in lib/data/org.ts (only the document-relevant fields).
const mapOrg = (r) => ({
  name: r.name || '', legalName: r.legal_name || '', legalNameEn: r.legal_name_en || '',
  taxId: r.tax_id || '', taxBranchCode: r.tax_branch_code || '', address: r.address || '',
  phone: r.phone || '', email: r.email || '', website: r.website || '',
  brandingLogo: r.branding_logo || '', documentLogo: r.document_logo || '',
  brandingColor: r.branding_color || '', accentColor: r.accent_color || '',
  signatoryName: r.signatory_name || '', signatoryTitle: r.signatory_title || '',
  signatureUrl: r.signature_url || '', stampUrl: r.stamp_url || '', docFooterNote: r.doc_footer_note || '',
  bankName: r.bank_name || '', bankAccountNo: r.bank_account_no || '', bankAccountName: r.bank_account_name || '',
  profileVersion: Number(r.profile_version) || 1,
});

async function all(table, select, build) {
  const out = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await build(sb.from(table).select(select)).range(from, from + 999);
    if (error) throw new Error(`${table}: ${error.message}`);
    out.push(...(data || []));
    if (!data || data.length < 1000) break;
  }
  return out;
}

const receiptOf = (notes) => {
  const s = String(notes || '');
  const m = s.match(/<!--COD_SETTLED:([\s\S]*?)-->/);
  if (m) { try { const d = JSON.parse(m[1]); if (d.receiptNo) return { no: d.receiptNo, at: d.settledAt, by: d.settledBy }; } catch {} }
  const t = s.match(/\(REC-([^)]+)\)/);
  return t ? { no: `REC-${t[1]}` } : null;
};

const backfilledAt = new Date().toISOString();
console.log('MODE:', COMMIT ? 'COMMIT' : 'DRY-RUN');

let orgQ = sb.from('organizations').select('*');
if (onlyOrg) orgQ = orgQ.eq('id', onlyOrg);
const { data: orgs, error: orgErr } = await orgQ;
if (orgErr) throw new Error(orgErr.message);

const skipped = [];
for (const raw of orgs || []) {
  const org = mapOrg(raw);
  const orgId = raw.id;
  try {
    createDocumentSnapshot({ tenantId: orgId, documentType: 'CHECK', documentNo: 'CHECK', issuerProfile: org });
  } catch {
    skipped.push(`${orgId} (${org.name || '-'})`);
    continue;
  }

  const existing = new Set(
    (await all('document_snapshots', 'document_type,document_id', (q) => q.eq('tenant_id', orgId)))
      .map((r) => `${r.document_type}|${r.document_id}`),
  );
  const docs = [];
  const orders = await all('outbound_orders', 'id,order_no,status,notes,shipped_at,created_at', (q) => q.eq('org_id', orgId));
  for (const o of orders) {
    if (['SHIPPED', 'DELIVERED'].includes(o.status)) {
      docs.push({ type: 'DELIVERY_NOTE', id: String(o.id), no: o.order_no || String(o.id), at: o.shipped_at || o.created_at });
    }
    const rec = receiptOf(o.notes);
    if (rec) docs.push({ type: 'COD_RECEIPT', id: rec.no, no: rec.no, at: rec.at, by: rec.by });
  }
  const pos = await all('purchase_orders', 'id,po_number,status,updated_at,created_at', (q) => q.eq('org_id', orgId).in('status', ['ORDERED', 'RECEIVED']));
  for (const p of pos) docs.push({ type: 'PURCHASE_ORDER', id: String(p.id), no: p.po_number || String(p.id), at: p.created_at });

  const seen = new Set();
  const todo = docs.filter((d) => {
    const k = `${d.type}|${d.id}`;
    if (existing.has(k) || seen.has(k)) return false;
    seen.add(k);
    return true;
  });
  const count = (t) => todo.filter((d) => d.type === t).length;
  console.log(`\norg ${orgId} — ${org.legalName} / ${org.taxId}`);
  console.log(`  to backfill: DELIVERY_NOTE ${count('DELIVERY_NOTE')} | COD_RECEIPT ${count('COD_RECEIPT')} | PURCHASE_ORDER ${count('PURCHASE_ORDER')}`);
  if (!COMMIT || todo.length === 0) continue;

  const rows = todo.map((d) => {
    const snap = createDocumentSnapshot({
      tenantId: orgId,
      documentType: d.type,
      documentNo: d.no,
      issuerProfile: org,
      issuedAt: d.at || backfilledAt,
      snapshotSource: 'backfill',
      payload: { backfilledAt },
    });
    return {
      tenant_id: orgId, document_type: d.type, document_id: d.id, document_number: d.no,
      issuer_entity_id: snap.legalEntityId, issued_snapshot: snap, snapshot_checksum: snap.contentHash,
      issued_at: snap.issuedAt, issued_by: d.by || 'backfill',
    };
  });
  let written = 0;
  for (let i = 0; i < rows.length; i += 200) {
    const { error } = await sb.from('document_snapshots')
      .upsert(rows.slice(i, i + 200), { onConflict: 'tenant_id,document_type,document_id', ignoreDuplicates: true });
    if (error) throw new Error(`insert: ${error.message} (รัน migration 012 แล้วหรือยัง?)`);
    written += Math.min(200, rows.length - i);
  }
  console.log(`  ✓ wrote ${written}`);
}
if (skipped.length) console.log(`\nSKIPPED (โปรไฟล์นิติบุคคลไม่ครบ): ${skipped.join(', ')}`);
if (!COMMIT) console.log('\nDRY-RUN — nothing written. Re-run with --commit after checking each org profile.');
console.log('Fields frozen:', ORG_SNAPSHOT_FIELDS.join(', '));
