-- Wave 1: Align public.organizations schema with lib/data/org.ts and extend white-label + legal entity profile fields.
ALTER TABLE public.organizations
  ADD COLUMN IF NOT EXISTS legal_name TEXT DEFAULT '',
  ADD COLUMN IF NOT EXISTS legal_name_en TEXT DEFAULT '',
  ADD COLUMN IF NOT EXISTS tax_id TEXT DEFAULT '',
  ADD COLUMN IF NOT EXISTS tax_branch_code TEXT DEFAULT '',
  ADD COLUMN IF NOT EXISTS address TEXT DEFAULT '',
  ADD COLUMN IF NOT EXISTS phone TEXT DEFAULT '',
  ADD COLUMN IF NOT EXISTS email TEXT DEFAULT '',
  ADD COLUMN IF NOT EXISTS website TEXT DEFAULT '',
  ADD COLUMN IF NOT EXISTS bank_name TEXT DEFAULT '',
  ADD COLUMN IF NOT EXISTS bank_account_no TEXT DEFAULT '',
  ADD COLUMN IF NOT EXISTS bank_account_name TEXT DEFAULT '',
  ADD COLUMN IF NOT EXISTS document_logo TEXT DEFAULT '',
  ADD COLUMN IF NOT EXISTS signatory_name TEXT DEFAULT '',
  ADD COLUMN IF NOT EXISTS signatory_title TEXT DEFAULT '',
  ADD COLUMN IF NOT EXISTS signature_url TEXT DEFAULT '',
  ADD COLUMN IF NOT EXISTS stamp_url TEXT DEFAULT '',
  ADD COLUMN IF NOT EXISTS accent_color TEXT DEFAULT '#10b981',
  ADD COLUMN IF NOT EXISTS doc_footer_note TEXT DEFAULT '',
  ADD COLUMN IF NOT EXISTS profile_version INTEGER DEFAULT 1,
  ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ DEFAULT now();

NOTIFY pgrst, 'reload schema';
