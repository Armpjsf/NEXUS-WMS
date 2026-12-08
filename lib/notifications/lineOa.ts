// Server-only LINE OA Messaging API client & encrypted per-tenant credential store.
// Never expose raw channelSecret or channelAccessToken in API responses or logs.

import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createHmac,
  randomBytes,
  timingSafeEqual,
} from 'node:crypto';
import { getServiceSupabase } from '@/lib/supabase';
import { errorMessage } from '@/lib/errors';

const AES_ALGO = 'aes-256-gcm';
const CIPHER_VERSION = 'v1';
const DEV_FALLBACK_ENCRYPTION_SEED = 'nexus-wms-dev-line-oa-encryption-key-not-for-prod';

export type LineBotSlot = 1 | 2;

export interface LineBotInfo {
  userId?: string;
  basicId?: string;
  displayName?: string;
  pictureUrl?: string;
  chatMode?: string;
  markAsReadMode?: string;
}

export interface LineOaChannelPublicInfo {
  configured: boolean;
  source: 'db' | 'env' | 'none';
  orgId: string;
  botSlot: LineBotSlot;
  botName: string | null;
  botPictureUrl: string | null;
  botBasicId: string | null;
  secretHint: string | null;
  tokenHint: string | null;
  hasChannelSecret: boolean;
  hasChannelAccessToken: boolean;
  webhookToken: string | null;
  webhookPath: string | null;
  defaultTargetId: string | null;
  isActive: boolean;
  lastTestedAt: string | null;
  lastTestStatus: string | null;
  lastTestError: string | null;
  updatedAt: string | null;
}

export interface ResolvedLineOaChannel extends LineOaChannelPublicInfo {
  channelSecret: string;
  channelAccessToken: string;
}

export interface SaveOrgLineChannelPayload {
  botSlot?: LineBotSlot;
  channelSecret?: string;
  channelAccessToken?: string;
  defaultTargetId?: string | null;
  isActive?: boolean;
  botName?: string | null;
  botPictureUrl?: string | null;
  botBasicId?: string | null;
  regenerateWebhookToken?: boolean;
}

export interface PushLineOaMessageInput {
  accessToken: string;
  to: string;
  text: string;
}

export interface PushLineOaMessageResult {
  ok: boolean;
  status: number;
  error?: string;
}

export interface TestLineOaConnectionInput {
  accessToken: string;
  targetId?: string | null;
  orgName?: string | null;
  testMessage?: string | null;
}

export interface TestLineOaConnectionResult {
  ok: boolean;
  status: number;
  botInfo?: LineBotInfo;
  pushSent: boolean;
  error?: string;
}

function normalizeBotSlot(slot?: number | null): LineBotSlot {
  return slot === 2 ? 2 : 1;
}

function getLineEncryptionSeed(): string {
  const configured = (
    process.env.LINE_CREDENTIALS_ENCRYPTION_KEY ||
    process.env.JWT_SECRET ||
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    ''
  ).trim();
  if (configured) return configured;

  const isProdRuntime =
    process.env.NODE_ENV === 'production' && process.env.NEXT_PHASE !== 'phase-production-build';
  if (isProdRuntime) {
    throw new Error(
      'LINE_CREDENTIALS_ENCRYPTION_KEY (or JWT_SECRET / SUPABASE_SERVICE_ROLE_KEY) is required in production',
    );
  }
  return DEV_FALLBACK_ENCRYPTION_SEED;
}

function deriveAesKey(): Buffer {
  return createHash('sha256').update(getLineEncryptionSeed(), 'utf8').digest();
}

export function encryptLineSecret(plaintext: string): string {
  const value = String(plaintext);
  if (!value) {
    throw new Error('Cannot encrypt an empty LINE credential');
  }
  const key = deriveAesKey();
  const iv = randomBytes(12);
  const cipher = createCipheriv(AES_ALGO, key, iv);
  const encrypted = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return `${CIPHER_VERSION}:${iv.toString('base64url')}:${authTag.toString('base64url')}:${encrypted.toString('base64url')}`;
}

export function decryptLineSecret(encoded: string): string {
  const parts = String(encoded || '').split(':');
  if (parts.length !== 4 || parts[0] !== CIPHER_VERSION) {
    throw new Error('Invalid encrypted LINE credential format');
  }
  const [, ivB64, tagB64, dataB64] = parts;
  const iv = Buffer.from(ivB64, 'base64url');
  const authTag = Buffer.from(tagB64, 'base64url');
  const ciphertext = Buffer.from(dataB64, 'base64url');

  if (iv.length !== 12 || authTag.length !== 16) {
    throw new Error('Invalid encrypted LINE credential parameters');
  }

  const key = deriveAesKey();
  const decipher = createDecipheriv(AES_ALGO, key, iv);
  decipher.setAuthTag(authTag);
  const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  return decrypted.toString('utf8');
}

export function maskSecret(value?: string | null): string {
  const clean = (value || '').trim();
  if (!clean) return '';
  if (clean.length <= 4) return '••••';
  if (clean.length <= 8) return `${clean.slice(0, 2)}••••`;
  return `${clean.slice(0, 4)}••••${clean.slice(-4)}`;
}

export function generateWebhookToken(): string {
  return randomBytes(24).toString('base64url');
}

export function verifyLineSignature(
  rawBody: string | Buffer,
  signatureHeader: string | null | undefined,
  channelSecret: string,
): boolean {
  const sig = (signatureHeader || '').trim();
  const secret = (channelSecret || '').trim();
  if (!sig || !secret) return false;

  const expected = createHmac('sha256', secret).update(rawBody).digest('base64');
  const actualBuf = Buffer.from(sig, 'utf8');
  const expectedBuf = Buffer.from(expected, 'utf8');
  if (actualBuf.length !== expectedBuf.length) return false;
  return timingSafeEqual(actualBuf, expectedBuf);
}

export function toPublicLineChannelInfo(
  channel: ResolvedLineOaChannel | null,
  orgId: string,
  botSlot: LineBotSlot = 1,
): LineOaChannelPublicInfo {
  if (!channel) {
    return {
      configured: false,
      source: 'none',
      orgId,
      botSlot: normalizeBotSlot(botSlot),
      botName: null,
      botPictureUrl: null,
      botBasicId: null,
      secretHint: null,
      tokenHint: null,
      hasChannelSecret: false,
      hasChannelAccessToken: false,
      webhookToken: null,
      webhookPath: null,
      defaultTargetId: null,
      isActive: true,
      lastTestedAt: null,
      lastTestStatus: null,
      lastTestError: null,
      updatedAt: null,
    };
  }

  return {
    configured: channel.configured,
    source: channel.source,
    orgId: channel.orgId,
    botSlot: channel.botSlot,
    botName: channel.botName,
    botPictureUrl: channel.botPictureUrl,
    botBasicId: channel.botBasicId,
    secretHint: channel.secretHint,
    tokenHint: channel.tokenHint,
    hasChannelSecret: channel.hasChannelSecret,
    hasChannelAccessToken: channel.hasChannelAccessToken,
    webhookToken: channel.webhookToken,
    webhookPath: channel.webhookPath,
    defaultTargetId: channel.defaultTargetId,
    isActive: channel.isActive,
    lastTestedAt: channel.lastTestedAt,
    lastTestStatus: channel.lastTestStatus,
    lastTestError: channel.lastTestError,
    updatedAt: channel.updatedAt,
  };
}

function mapDbRowToResolvedChannel(row: any): ResolvedLineOaChannel | null {
  if (!row) return null;
  let channelSecret = '';
  let channelAccessToken = '';
  try {
    if (row.channel_secret_enc) {
      channelSecret = decryptLineSecret(row.channel_secret_enc);
    }
    if (row.channel_access_token_enc) {
      channelAccessToken = decryptLineSecret(row.channel_access_token_enc);
    }
  } catch {
    return null;
  }

  const webhookToken = row.webhook_token || null;
  return {
    configured: Boolean(channelAccessToken && channelSecret),
    source: 'db',
    orgId: String(row.org_id),
    botSlot: normalizeBotSlot(Number(row.bot_slot)),
    botName: row.bot_name || null,
    botPictureUrl: row.bot_picture_url || null,
    botBasicId: row.bot_basic_id || null,
    secretHint: row.secret_hint || (channelSecret ? maskSecret(channelSecret) : null),
    tokenHint: row.token_hint || (channelAccessToken ? maskSecret(channelAccessToken) : null),
    hasChannelSecret: Boolean(channelSecret),
    hasChannelAccessToken: Boolean(channelAccessToken),
    webhookToken,
    webhookPath: webhookToken ? `/api/line/webhook/${webhookToken}` : null,
    defaultTargetId: row.default_target_id || null,
    isActive: row.is_active !== false,
    lastTestedAt: row.last_tested_at || null,
    lastTestStatus: row.last_test_status || null,
    lastTestError: row.last_test_error || null,
    updatedAt: row.updated_at || null,
    channelSecret,
    channelAccessToken,
  };
}

function getEnvFallbackLineChannel(orgId: string, botSlot: LineBotSlot): ResolvedLineOaChannel | null {
  const accessToken = (process.env.LINE_CHANNEL_ACCESS_TOKEN || '').trim();
  const channelSecret = (process.env.LINE_CHANNEL_SECRET || '').trim();
  const defaultTargetId = (
    process.env.LINE_DEFAULT_TARGET_ID ||
    process.env.LINE_OA_TARGET_ID ||
    ''
  ).trim();

  if (!accessToken && !channelSecret) return null;

  return {
    configured: Boolean(accessToken),
    source: 'env',
    orgId,
    botSlot,
    botName: null,
    botPictureUrl: null,
    botBasicId: null,
    secretHint: channelSecret ? maskSecret(channelSecret) : null,
    tokenHint: accessToken ? maskSecret(accessToken) : null,
    hasChannelSecret: Boolean(channelSecret),
    hasChannelAccessToken: Boolean(accessToken),
    webhookToken: null,
    webhookPath: null,
    defaultTargetId: defaultTargetId || null,
    isActive: true,
    lastTestedAt: null,
    lastTestStatus: null,
    lastTestError: null,
    updatedAt: null,
    channelSecret,
    channelAccessToken: accessToken,
  };
}

export async function getOrgLineChannel(
  orgId: string,
  botSlot: LineBotSlot = 1,
): Promise<ResolvedLineOaChannel | null> {
  const slot = normalizeBotSlot(botSlot);
  const cleanOrgId = (orgId || '').trim();

  if (cleanOrgId) {
    try {
      const db = getServiceSupabase();
      const { data, error } = await db
        .from('line_oa_channels')
        .select('*')
        .eq('org_id', cleanOrgId)
        .eq('bot_slot', slot)
        .maybeSingle();

      if (!error && data) {
        return mapDbRowToResolvedChannel(data);
      }
    } catch {
      // Fall through to env fallback if DB table is not migrated yet
    }
  }

  return getEnvFallbackLineChannel(cleanOrgId || 'env', slot);
}

export async function getLineChannelByWebhookToken(
  webhookToken: string,
): Promise<ResolvedLineOaChannel | null> {
  const token = (webhookToken || '').trim();
  if (!token) return null;

  const db = getServiceSupabase();
  // org-scope-ok: webhook lookup by unguessable per-org webhook_token
  const { data, error } = await db
    .from('line_oa_channels')
    .select('*')
    .eq('webhook_token', token)
    .maybeSingle();

  if (error || !data) return null;
  return mapDbRowToResolvedChannel(data);
}

export async function saveOrgLineChannel(
  orgId: string,
  payload: SaveOrgLineChannelPayload,
): Promise<LineOaChannelPublicInfo> {
  const cleanOrgId = (orgId || '').trim();
  if (!cleanOrgId) {
    throw new Error('Organization context is required');
  }
  const slot = normalizeBotSlot(payload.botSlot);
  const db = getServiceSupabase();

  const { data: existing, error: fetchError } = await db
    .from('line_oa_channels')
    .select('*')
    .eq('org_id', cleanOrgId)
    .eq('bot_slot', slot)
    .maybeSingle();

  if (fetchError) {
    throw new Error(`Database error reading LINE OA config: ${fetchError.message}`);
  }

  const nextSecret = payload.channelSecret?.trim();
  const nextToken = payload.channelAccessToken?.trim();

  let channelSecretEnc = existing?.channel_secret_enc || '';
  let secretHint = existing?.secret_hint || null;
  if (nextSecret) {
    channelSecretEnc = encryptLineSecret(nextSecret);
    secretHint = maskSecret(nextSecret);
  }

  let channelAccessTokenEnc = existing?.channel_access_token_enc || '';
  let tokenHint = existing?.token_hint || null;
  if (nextToken) {
    channelAccessTokenEnc = encryptLineSecret(nextToken);
    tokenHint = maskSecret(nextToken);
  }

  if (!channelSecretEnc || !channelAccessTokenEnc) {
    throw new Error('กรุณากรอกทั้ง Channel Secret และ Channel Access Token');
  }

  const webhookToken =
    payload.regenerateWebhookToken || !existing?.webhook_token
      ? generateWebhookToken()
      : existing.webhook_token;

  const now = new Date().toISOString();
  const rowToSave = {
    org_id: cleanOrgId,
    bot_slot: slot,
    bot_name: payload.botName !== undefined ? payload.botName : existing?.bot_name ?? null,
    bot_picture_url:
      payload.botPictureUrl !== undefined ? payload.botPictureUrl : existing?.bot_picture_url ?? null,
    bot_basic_id:
      payload.botBasicId !== undefined ? payload.botBasicId : existing?.bot_basic_id ?? null,
    channel_secret_enc: channelSecretEnc,
    channel_access_token_enc: channelAccessTokenEnc,
    secret_hint: secretHint,
    token_hint: tokenHint,
    webhook_token: webhookToken,
    default_target_id:
      payload.defaultTargetId !== undefined
        ? payload.defaultTargetId?.trim() || null
        : existing?.default_target_id ?? null,
    is_active: payload.isActive !== undefined ? Boolean(payload.isActive) : existing?.is_active ?? true,
    updated_at: now,
  };

  const { data: saved, error: upsertError } = await db
    .from('line_oa_channels')
    .upsert(rowToSave, { onConflict: 'org_id,bot_slot' })
    .select('*')
    .single();

  if (upsertError || !saved) {
    throw new Error(`บันทึกการตั้งค่า LINE OA ไม่สำเร็จ: ${upsertError?.message || 'unknown error'}`);
  }

  const resolved = mapDbRowToResolvedChannel(saved);
  return toPublicLineChannelInfo(resolved, cleanOrgId, slot);
}

export async function recordOrgLineTestResult(
  orgId: string,
  botSlot: LineBotSlot,
  result: TestLineOaConnectionResult,
  updateBotProfile = true,
): Promise<void> {
  const cleanOrgId = (orgId || '').trim();
  if (!cleanOrgId) return;
  const slot = normalizeBotSlot(botSlot);
  const db = getServiceSupabase();

  const patch: Record<string, unknown> = {
    last_tested_at: new Date().toISOString(),
    last_test_status: result.ok ? 'OK' : 'FAILED',
    last_test_error: result.ok ? null : result.error || 'Connection test failed',
    updated_at: new Date().toISOString(),
  };

  if (updateBotProfile && result.botInfo) {
    if (result.botInfo.displayName !== undefined) patch.bot_name = result.botInfo.displayName || null;
    if (result.botInfo.pictureUrl !== undefined) patch.bot_picture_url = result.botInfo.pictureUrl || null;
    if (result.botInfo.basicId !== undefined) patch.bot_basic_id = result.botInfo.basicId || null;
  }

  await db
    .from('line_oa_channels')
    .update(patch)
    .eq('org_id', cleanOrgId)
    .eq('bot_slot', slot);
}

async function parseLineApiError(res: Response): Promise<string> {
  try {
    const json = (await res.json()) as { message?: string; details?: Array<{ message?: string }> };
    const detail = json.details?.map((d) => d.message).filter(Boolean).join('; ');
    return [json.message, detail].filter(Boolean).join(' — ') || `LINE API HTTP ${res.status}`;
  } catch {
    return `LINE API HTTP ${res.status}`;
  }
}

export async function pushLineOaMessage({
  accessToken,
  to,
  text,
}: PushLineOaMessageInput): Promise<PushLineOaMessageResult> {
  const token = (accessToken || '').trim();
  const target = (to || '').trim();
  const messageText = String(text || '').trim().slice(0, 5000);

  if (!token) {
    return { ok: false, status: 400, error: 'Missing LINE Channel Access Token' };
  }
  if (!target) {
    return { ok: false, status: 400, error: 'Missing LINE target ID (User/Group ID)' };
  }
  if (!messageText) {
    return { ok: false, status: 400, error: 'Message text cannot be empty' };
  }

  try {
    const res = await fetch('https://api.line.me/v2/bot/message/push', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        to: target,
        messages: [{ type: 'text', text: messageText }],
      }),
    });

    if (!res.ok) {
      return { ok: false, status: res.status, error: await parseLineApiError(res) };
    }
    return { ok: true, status: res.status };
  } catch (err) {
    return { ok: false, status: 502, error: errorMessage(err) };
  }
}

export async function replyLineOaMessage(input: {
  accessToken: string;
  replyToken: string;
  text: string;
}): Promise<PushLineOaMessageResult> {
  const token = (input.accessToken || '').trim();
  const replyToken = (input.replyToken || '').trim();
  const messageText = String(input.text || '').trim().slice(0, 5000);

  if (!token || !replyToken || !messageText) {
    return { ok: false, status: 400, error: 'Missing accessToken, replyToken, or text' };
  }

  try {
    const res = await fetch('https://api.line.me/v2/bot/message/reply', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        replyToken,
        messages: [{ type: 'text', text: messageText }],
      }),
    });

    if (!res.ok) {
      return { ok: false, status: res.status, error: await parseLineApiError(res) };
    }
    return { ok: true, status: res.status };
  } catch (err) {
    return { ok: false, status: 502, error: errorMessage(err) };
  }
}

export async function testLineOaConnection({
  accessToken,
  targetId,
  orgName,
  testMessage,
}: TestLineOaConnectionInput): Promise<TestLineOaConnectionResult> {
  const token = (accessToken || '').trim();
  if (!token) {
    return { ok: false, status: 400, pushSent: false, error: 'Missing LINE Channel Access Token' };
  }

  let botInfo: LineBotInfo | undefined;
  try {
    const infoRes = await fetch('https://api.line.me/v2/bot/info', {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${token}`,
      },
    });

    if (!infoRes.ok) {
      return {
        ok: false,
        status: infoRes.status,
        pushSent: false,
        error: await parseLineApiError(infoRes),
      };
    }

    botInfo = (await infoRes.json()) as LineBotInfo;
  } catch (err) {
    return {
      ok: false,
      status: 502,
      pushSent: false,
      error: `ไม่สามารถเชื่อมต่อ LINE API: ${errorMessage(err)}`,
    };
  }

  const cleanTarget = (targetId || '').trim();
  if (!cleanTarget) {
    return {
      ok: true,
      status: 200,
      botInfo,
      pushSent: false,
    };
  }

  const label = (orgName || '').trim() || 'NEXUS WMS';
  const text =
    (testMessage || '').trim() ||
    `✅ เชื่อมต่อ LINE OA กับ ${label} สำเร็จ!\n🤖 บอท: ${botInfo?.displayName || 'LINE OA'}\nพร้อมรับการแจ้งเตือนจากคลังสินค้าแล้ว`;

  const pushRes = await pushLineOaMessage({
    accessToken: token,
    to: cleanTarget,
    text,
  });

  if (!pushRes.ok) {
    return {
      ok: false,
      status: pushRes.status,
      botInfo,
      pushSent: false,
      error: `เชื่อมต่อบอทสำเร็จ แต่ส่งข้อความทดสอบไม่สำเร็จ: ${pushRes.error}`,
    };
  }

  return {
    ok: true,
    status: 200,
    botInfo,
    pushSent: true,
  };
}
