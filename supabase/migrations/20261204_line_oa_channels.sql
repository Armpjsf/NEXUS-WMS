-- Wave 4: Multi-tenant LINE OA Messaging API channel configuration (replaces LINE Notify).
CREATE TABLE IF NOT EXISTS public.line_oa_channels (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id UUID NOT NULL,
  bot_slot SMALLINT NOT NULL DEFAULT 1 CHECK (bot_slot IN (1, 2)),
  bot_name TEXT,
  bot_picture_url TEXT,
  bot_basic_id TEXT,
  channel_secret_enc TEXT NOT NULL,
  channel_access_token_enc TEXT NOT NULL,
  secret_hint TEXT,
  token_hint TEXT,
  webhook_token TEXT NOT NULL UNIQUE,
  default_target_id TEXT,
  is_active BOOLEAN NOT NULL DEFAULT true,
  last_tested_at TIMESTAMPTZ,
  last_test_status TEXT,
  last_test_error TEXT,
  created_at TIMESTAMPTZ DEFAULT now(),
  updated_at TIMESTAMPTZ DEFAULT now(),
  UNIQUE (org_id, bot_slot)
);

CREATE INDEX IF NOT EXISTS idx_line_oa_channels_org_slot
  ON public.line_oa_channels (org_id, bot_slot);

ALTER TABLE public.line_oa_channels ENABLE ROW LEVEL SECURITY;

NOTIFY pgrst, 'reload schema';
