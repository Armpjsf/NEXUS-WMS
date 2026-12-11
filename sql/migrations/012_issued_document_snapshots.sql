-- MIG-13: Issued-document snapshots are written by the app (CLAUDE.md §6.4) and are immutable.
-- Additive & idempotent. Safe whether or not 005 was already run (re-declares the table IF NOT EXISTS).
--
-- Written by the app at issue time (one row per document, UNIQUE (tenant_id, document_type, document_id)):
--   DELIVERY_NOTE  ← outbound order → SHIPPED            (lib/data/orders.ts updateOrder)
--   COD_RECEIPT    ← COD settlement issues REC-…         (lib/data/cod.ts)
--   PURCHASE_ORDER ← PO DRAFT → ORDERED (sent to supplier) (app/api/po/create PATCH)
-- tenant_id = organizations.id (org_id). After running: NOTIFY pgrst, 'reload schema';

CREATE TABLE IF NOT EXISTS document_snapshots (
  snapshot_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id TEXT NOT NULL,
  document_type TEXT NOT NULL,
  document_id TEXT NOT NULL,
  document_number TEXT NOT NULL,
  issuer_entity_id TEXT,
  issued_snapshot JSONB NOT NULL,
  snapshot_checksum TEXT NOT NULL,
  issued_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  issued_by TEXT NOT NULL,
  UNIQUE (tenant_id, document_type, document_id)
);

CREATE INDEX IF NOT EXISTS idx_document_snapshots_tenant_number
  ON document_snapshots (tenant_id, document_type, document_number);

-- Lock the table like the other tenant tables: service role only (app enforces org scope).
ALTER TABLE document_snapshots ENABLE ROW LEVEL SECURITY;

-- Immutability: the frozen issuer / number / checksum can never be rewritten.
CREATE OR REPLACE FUNCTION wms_document_snapshot_immutable()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.issued_snapshot IS DISTINCT FROM OLD.issued_snapshot
     OR NEW.snapshot_checksum IS DISTINCT FROM OLD.snapshot_checksum
     OR NEW.document_number IS DISTINCT FROM OLD.document_number
     OR NEW.tenant_id IS DISTINCT FROM OLD.tenant_id THEN
    RAISE EXCEPTION 'document_snapshots row % is immutable', OLD.snapshot_id USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_document_snapshots_immutable ON document_snapshots;
CREATE TRIGGER trg_document_snapshots_immutable
  BEFORE UPDATE ON document_snapshots
  FOR EACH ROW EXECUTE FUNCTION wms_document_snapshot_immutable();

NOTIFY pgrst, 'reload schema';
