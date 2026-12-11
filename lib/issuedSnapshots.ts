// Issued-document snapshots (CLAUDE.md §6.4): the organization's legal/branding
// profile is frozen into `document_snapshots` ONCE, when a document is issued,
// so later Settings edits never change a document that already went out.
//
//   DELIVERY_NOTE  — order → SHIPPED            (lib/data/orders.ts)
//   COD_RECEIPT    — COD settlement REC-…       (lib/data/cod.ts)
//   PURCHASE_ORDER — PO DRAFT → ORDERED         (app/api/po/create PATCH)
//
// Rows are keyed (tenant_id = org id, document_type, document_id) and are
// immutable (UNIQUE + trigger in sql/migrations/012). Server-only.
import { supabase } from '@/lib/supabase';
import { getOrg } from '@/lib/data/org';
import { createDocumentSnapshot, toDocumentShellSnapshot, type DocumentSnapshot } from '@/lib/documentSnapshot';

export type IssuedDocumentType = 'DELIVERY_NOTE' | 'COD_RECEIPT' | 'PURCHASE_ORDER';

/** document_snapshots missing (migration 005/012 not run) or schema cache stale. */
function isMissingTableError(err: { code?: string; message?: string } | null | undefined): boolean {
  if (!err) return false;
  return err.code === '42P01' || err.code === 'PGRST205' || /document_snapshots/.test(String(err.message || '')) && /not find|does not exist/i.test(String(err.message || ''));
}

/**
 * Build the snapshot from the org's CURRENT profile. Throws SETUP_REQUIRED
 * (code + status 400) when legal name / tax id / address is missing — call it
 * BEFORE any side effect of issuing.
 */
export async function buildOrgSnapshot(input: {
  orgId: string;
  documentType: IssuedDocumentType;
  documentNo: string;
  payload?: Record<string, unknown>;
}): Promise<DocumentSnapshot> {
  const org = await getOrg(input.orgId);
  return createDocumentSnapshot({
    tenantId: input.orgId,
    documentType: input.documentType,
    documentNo: input.documentNo,
    issuerProfile: org as unknown as Record<string, unknown> | null,
    payload: input.payload,
  });
}

export async function findIssuedSnapshot(
  orgId: string,
  documentType: IssuedDocumentType,
  documentId: string,
): Promise<DocumentSnapshot | null> {
  const { data, error } = await supabase
    .from('document_snapshots')
    .select('issued_snapshot')
    .eq('tenant_id', orgId)
    .eq('document_type', documentType)
    .eq('document_id', documentId)
    .maybeSingle();
  if (error) {
    if (!isMissingTableError(error)) console.warn('[issuedSnapshots] read failed:', error.message);
    return null;
  }
  return (data?.issued_snapshot as DocumentSnapshot) || null;
}

/**
 * Persist an already-built snapshot. Idempotent: if one exists for this document
 * the existing (original) snapshot is kept and returned. Returns null (and logs)
 * when the table does not exist yet, so issuing never fails on a missing migration.
 */
export async function persistIssuedSnapshot(input: {
  orgId: string;
  documentType: IssuedDocumentType;
  documentId: string;
  snapshot: DocumentSnapshot;
  issuedBy: string;
}): Promise<DocumentSnapshot | null> {
  const existing = await findIssuedSnapshot(input.orgId, input.documentType, input.documentId);
  if (existing) return existing;

  const orgId = input.orgId;
  const { error } = await supabase.from('document_snapshots').insert({
    tenant_id: orgId,
    document_type: input.documentType,
    document_id: input.documentId,
    document_number: input.snapshot.documentNo,
    issuer_entity_id: input.snapshot.legalEntityId,
    issued_snapshot: input.snapshot,
    snapshot_checksum: input.snapshot.contentHash,
    issued_at: input.snapshot.issuedAt,
    issued_by: input.issuedBy || 'system',
  });
  if (!error) return input.snapshot;
  if (error.code === '23505') {
    // Lost a race with a concurrent issue — the first writer's snapshot wins.
    return findIssuedSnapshot(orgId, input.documentType, input.documentId);
  }
  if (isMissingTableError(error)) {
    console.error(
      `[issuedSnapshots] document_snapshots table missing — ${input.documentType} ${input.snapshot.documentNo} issued WITHOUT snapshot. ` +
      'Run sql/migrations/012_issued_document_snapshots.sql',
    );
    return null;
  }
  throw new Error(`บันทึก snapshot เอกสารไม่สำเร็จ: ${error.message}`);
}

/** Snapshot shaped for `<DocumentShell issuedSnapshot>`; undefined when the document has none. */
export async function getDocumentShellSnapshot(
  orgId: string,
  documentType: IssuedDocumentType,
  documentId: string,
): Promise<Record<string, string> | undefined> {
  return toDocumentShellSnapshot(await findIssuedSnapshot(orgId, documentType, documentId));
}

export function isSetupRequiredError(e: unknown): boolean {
  return Boolean(e && typeof e === 'object' && (e as { code?: string }).code === 'SETUP_REQUIRED');
}
