import { NextResponse } from 'next/server';
import { timingSafeEqual } from 'node:crypto';
import { getServiceSupabase } from '@/lib/supabase';
import { validateIntegrationUrl } from '@/lib/urlSecurity';
import {
  processOutboxBatch,
  signWebhookPayload,
  SupabaseOutboxInboxRepository,
  type OutboxEventRecord,
} from '@/lib/integrationOutboxInbox';

export const dynamic = 'force-dynamic';

function isAuthorizedCron(request: Request): boolean {
  const expected = String(process.env.CRON_SECRET || '').trim();
  if (!expected) return false;
  const auth = String(request.headers.get('authorization') || '');
  const provided = auth.startsWith('Bearer ') ? auth.slice(7).trim() : auth.trim();
  if (!provided) return false;
  const a = Buffer.from(provided, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  return a.length === b.length && timingSafeEqual(a, b);
}

async function resolveTargetForEvent(event: OutboxEventRecord): Promise<{ url?: string; error?: string }> {
  let targetUrl = (process.env.TMS_API_URL || '').trim();
  try {
    const db = getServiceSupabase();
    // org-scope-ok: integration_connections scopes by tenant_id
    const { data: conn } = await db
      .from('integration_connections')
      .select('target_base_url, status')
      .eq('connection_id', event.connectionId)
      .eq('tenant_id', event.tenantId)
      .maybeSingle();
    if (conn) {
      if (conn.status !== 'active') {
        return { error: `Connection ${event.connectionId} is ${conn.status}` };
      }
      if (conn.target_base_url) {
        targetUrl = String(conn.target_base_url).trim();
      }
    }
  } catch {
    // fallback to TMS_API_URL if integration_connections table is absent
  }

  const check = validateIntegrationUrl(targetUrl);
  if (!check.valid || !check.url) {
    return { error: check.error || 'Invalid integration target URL' };
  }
  return { url: check.url };
}

/**
 * A dispatch that only succeeded via the outbox retry must still be linked back to the order,
 * otherwise outbound_orders.tms_job_id stays empty (no tracking, status sync or re-ship guard).
 * Best-effort: a failure here must never fail the delivery itself (TMS already accepted it).
 */
async function linkTmsJobToOrder(event: OutboxEventRecord, bodyText: string): Promise<void> {
  try {
    const parsed = bodyText ? JSON.parse(bodyText) : {};
    const payload = (event.payload || {}) as Record<string, unknown>;
    const jobId = String(parsed?.job_id ?? payload.job_id ?? '').trim();
    if (!jobId || !event.aggregateId || !event.tenantId) return;
    const db = getServiceSupabase();
    // org-scope-ok: scoped by org_id = event.tenantId
    const { data: order } = await db
      .from('outbound_orders')
      .select('id, tms_job_id, tracking_no')
      .eq('id', event.aggregateId)
      .eq('org_id', event.tenantId)
      .maybeSingle();
    if (!order || order.tms_job_id) return;
    const baseUpdate = {
      tms_job_id: jobId,
      tms_status: 'New',
      tms_synced_at: new Date().toISOString(),
      ...(order.tracking_no ? {} : { tracking_no: jobId }),
    };
    const { error: upErr } = await db
      .from('outbound_orders')
      .update({
        ...baseUpdate,
        tms_dispatch_error: null,
      })
      .eq('id', event.aggregateId)
      .eq('org_id', event.tenantId)
      .is('tms_job_id', null);
    if (upErr) {
      console.warn('[outbox] writeback with tms_dispatch_error failed, retrying without it:', upErr.message);
      await db
        .from('outbound_orders')
        .update(baseUpdate)
        .eq('id', event.aggregateId)
        .eq('org_id', event.tenantId)
        .is('tms_job_id', null);
    }
  } catch (err) {
    console.warn('[outbox] failed to link tms_job_id after dispatch retry:', err instanceof Error ? err.message : err);
  }
}

export async function POST(request: Request) {
  if (!isAuthorizedCron(request)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const workerId = `wms-outbox-worker-${process.pid}-${Date.now()}`;
  const signingSecret = (process.env.NEXUS_SIGNING_SECRET || process.env.TMS_WEBHOOK_SECRET || '').trim();
  const keyId = (process.env.NEXUS_SIGNING_KEY_ID || 'key-v1').trim();
  const apiKey = (process.env.TMS_API_KEY || '').trim();
  const repo = new SupabaseOutboxInboxRepository(getServiceSupabase());

  try {
    const result = await processOutboxBatch(
      {
        workerId,
        limit: 25,
        leaseDurationMs: 30000,
        deliverFn: async (event, { rawBody, attemptTimestampSec }) => {
          const target = await resolveTargetForEvent(event);
          if (target.error || !target.url) {
            return { ok: false, httpStatus: 422, permanent: true, error: target.error || 'Missing target URL' };
          }
          const sigHeaders = signingSecret
            ? signWebhookPayload(rawBody, signingSecret, keyId, attemptTimestampSec)
            : {};
          const headers: Record<string, string> = {
            'Content-Type': 'application/json',
            'Idempotency-Key': event.eventId,
            'X-Nexus-Event-Id': event.eventId,
            'X-Nexus-Connection-Id': event.connectionId,
            ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
            ...sigHeaders,
          };
          const res = await fetch(target.url, {
            method: 'POST',
            headers,
            body: rawBody,
            redirect: 'error',
            signal: AbortSignal.timeout(8000),
          });
          const bodyText = await res.text().catch(() => '');
          const errText = res.ok ? undefined : bodyText || `HTTP ${res.status}`;
          if (res.ok && event.eventType === 'wms.dispatch.created') {
            await linkTmsJobToOrder(event, bodyText);
          }
          return { ok: res.ok, httpStatus: res.status, error: errText };
        },
      },
      repo,
    );

    return NextResponse.json({ success: true, workerId, ...result });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Outbox worker failed' },
      { status: 500 },
    );
  }
}

export const GET = POST;
