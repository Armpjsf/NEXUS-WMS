import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createHmac } from 'node:crypto';

const { state, mockSupabase } = vi.hoisted(() => {
  const s = {
    sessionUser: null as any,
    lineOaChannels: [] as any[],
    organizations: [] as any[],
  };

  function makeBuilder(table: string) {
    const filters: Array<{ col: string; val: unknown }> = [];
    let pendingUpsert: any = null;
    let pendingUpdate: Record<string, unknown> | null = null;

    const getRows = () => {
      if (table === 'line_oa_channels') return s.lineOaChannels;
      if (table === 'organizations') return s.organizations;
      return [];
    };

    const matchRows = () =>
      getRows().filter((row) => filters.every((f) => row[f.col] === f.val));

    const execute = async () => {
      const rows = getRows();
      if (pendingUpsert) {
        const item = { ...pendingUpsert };
        const idx = rows.findIndex(
          (r) => r.org_id === item.org_id && r.bot_slot === item.bot_slot,
        );
        if (idx >= 0) {
          rows[idx] = { ...rows[idx], ...item };
          return { data: rows[idx], error: null };
        }
        const created = { id: `chan-${rows.length + 1}`, ...item };
        rows.push(created);
        return { data: created, error: null };
      }

      const matched = matchRows();
      if (pendingUpdate) {
        for (const row of matched) {
          Object.assign(row, pendingUpdate);
        }
        return { data: matched, error: null };
      }
      return { data: matched.map((r) => ({ ...r })), error: null };
    };

    const builder: any = {
      select: vi.fn(() => builder),
      upsert: vi.fn((payload: any) => {
        pendingUpsert = payload;
        return builder;
      }),
      update: vi.fn((patch: Record<string, unknown>) => {
        pendingUpdate = patch;
        return builder;
      }),
      eq: vi.fn((col: string, val: unknown) => {
        filters.push({ col, val });
        return builder;
      }),
      maybeSingle: vi.fn(async () => {
        const res = await execute();
        const first = Array.isArray(res.data) ? res.data[0] ?? null : res.data;
        return { data: first, error: res.error };
      }),
      single: vi.fn(async () => {
        const res = await execute();
        const first = Array.isArray(res.data) ? res.data[0] ?? null : res.data;
        return { data: first, error: res.error };
      }),
      then: (resolve: any, reject: any) => execute().then(resolve, reject),
    };
    return builder;
  }

  return {
    state: s,
    mockSupabase: {
      from: vi.fn((table: string) => makeBuilder(table)),
    },
  };
});

vi.mock('@/lib/supabase', () => ({
  supabase: mockSupabase,
  getServiceSupabase: vi.fn(() => mockSupabase),
}));

vi.mock('@/lib/apiAuth', () => ({
  getSessionUser: vi.fn(async () => state.sessionUser),
  requireManagement: vi.fn(async () => {
    if (!state.sessionUser) {
      return {
        user: null,
        error: new Response(JSON.stringify({ error: 'Unauthorized' }), { status: 401 }),
      };
    }
    return { user: state.sessionUser, error: null };
  }),
}));

import {
  encryptLineSecret,
  decryptLineSecret,
  maskSecret,
  generateWebhookToken,
  verifyLineSignature,
  testLineOaConnection,
  saveOrgLineChannel,
  getOrgLineChannel,
} from '@/lib/notifications/lineOa';
import { dispatchNotification } from '@/lib/notifications/notificationGateway';
import { GET as getOrgLineOa, PUT as putOrgLineOa, POST as postOrgLineOa } from '@/app/api/org/line-oa/route';
import { POST as postLineWebhook } from '@/app/api/line/webhook/[webhookToken]/route';

const ORIGINAL_FETCH = globalThis.fetch;

describe('Wave 4: LINE OA Multi-Tenant Encryption, Webhook & Gateway', () => {
  beforeEach(() => {
    state.sessionUser = null;
    state.lineOaChannels = [];
    state.organizations = [{ id: 'org-1', name: 'ACME Cold Chain' }];
    vi.stubEnv('LINE_CREDENTIALS_ENCRYPTION_KEY', 'unit-test-line-encryption-key-2026');
    vi.stubEnv('LINE_CHANNEL_ACCESS_TOKEN', '');
    vi.stubEnv('LINE_CHANNEL_SECRET', '');
    vi.stubEnv('LINE_NOTIFY_TOKEN', '');
  });

  afterEach(() => {
    globalThis.fetch = ORIGINAL_FETCH;
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it('encrypts and decrypts credentials via AES-256-GCM without leaking plaintext', () => {
    const rawSecret = 'super-secret-channel-secret-123456';
    const rawToken = 'eyJhbGciOiJIUzI1NiJ9.long-lived-line-access-token.xyz';

    const encSecret = encryptLineSecret(rawSecret);
    const encToken = encryptLineSecret(rawToken);

    expect(encSecret).not.toContain(rawSecret);
    expect(encToken).not.toContain(rawToken);
    expect(encSecret.split(':')).toHaveLength(4);

    expect(decryptLineSecret(encSecret)).toBe(rawSecret);
    expect(decryptLineSecret(encToken)).toBe(rawToken);

    // Tampered authTag/ciphertext must fail decryption
    const parts = encSecret.split(':');
    parts[3] = parts[3].slice(0, -2) + (parts[3].endsWith('AA') ? 'BB' : 'AA');
    expect(() => decryptLineSecret(parts.join(':'))).toThrow();

    // Key priority fallback: JWT_SECRET when LINE_CREDENTIALS_ENCRYPTION_KEY is absent
    vi.stubEnv('LINE_CREDENTIALS_ENCRYPTION_KEY', '');
    vi.stubEnv('JWT_SECRET', 'jwt-fallback-secret');
    expect(() => decryptLineSecret(encSecret)).toThrow();
    const encWithJwt = encryptLineSecret(rawSecret);
    expect(decryptLineSecret(encWithJwt)).toBe(rawSecret);
  });

  it('masks secrets and tokens and generates unique webhook tokens', () => {
    expect(maskSecret('')).toBe('');
    expect(maskSecret('abcd')).toBe('••••');
    expect(maskSecret('abcdef')).toBe('ab••••');
    expect(maskSecret('1234567890abcdef')).toBe('1234••••cdef');

    const t1 = generateWebhookToken();
    const t2 = generateWebhookToken();
    expect(t1.length).toBeGreaterThanOrEqual(24);
    expect(t1).not.toBe(t2);
    expect(t1).toMatch(/^[A-Za-z0-9_-]+$/);
  });

  it('verifies x-line-signature using HMAC-SHA256 + timingSafeEqual', () => {
    const secret = 'line-channel-secret-test';
    const body = JSON.stringify({ destination: 'U1234', events: [] });
    const validSig = createHmac('sha256', secret).update(body).digest('base64');

    expect(verifyLineSignature(body, validSig, secret)).toBe(true);
    expect(verifyLineSignature(body + ' ', validSig, secret)).toBe(false);
    expect(verifyLineSignature(body, validSig, 'wrong-secret')).toBe(false);
    expect(verifyLineSignature(body, 'short', secret)).toBe(false);
    expect(verifyLineSignature(body, null, secret)).toBe(false);
    expect(verifyLineSignature(body, validSig, '')).toBe(false);
  });

  it('tests LINE OA connection via /v2/bot/info and optional /v2/bot/message/push', async () => {
    const fetchMock = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      const targetUrl = String(url);
      if (targetUrl === 'https://api.line.me/v2/bot/info') {
        expect(init?.method).toBe('GET');
        expect((init?.headers as Record<string, string>)?.Authorization).toBe('Bearer tok-live-123');
        return new Response(
          JSON.stringify({
            userId: 'Ubot001',
            basicId: '@nexuswms',
            displayName: 'NEXUS Warehouse Bot',
            pictureUrl: 'https://profile.line-scdn.net/bot.png',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (targetUrl === 'https://api.line.me/v2/bot/message/push') {
        expect(init?.method).toBe('POST');
        const parsed = JSON.parse(String(init?.body));
        expect(parsed.to).toBe('Cgroup999');
        expect(parsed.messages[0].text).toContain('ACME Cold Chain');
        return new Response(JSON.stringify({ sentMessages: [{ id: 'm1' }] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      throw new Error(`Unexpected URL: ${targetUrl}`);
    });
    globalThis.fetch = fetchMock as typeof fetch;

    const infoOnly = await testLineOaConnection({ accessToken: 'tok-live-123' });
    expect(infoOnly.ok).toBe(true);
    expect(infoOnly.pushSent).toBe(false);
    expect(infoOnly.botInfo?.displayName).toBe('NEXUS Warehouse Bot');
    expect(fetchMock).toHaveBeenCalledTimes(1);

    const withPush = await testLineOaConnection({
      accessToken: 'tok-live-123',
      targetId: 'Cgroup999',
      orgName: 'ACME Cold Chain',
    });
    expect(withPush.ok).toBe(true);
    expect(withPush.pushSent).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(3);

    // Invalid token returns clean error
    globalThis.fetch = vi.fn(async () =>
      new Response(JSON.stringify({ message: 'Invalid channel access token' }), { status: 401 }),
    ) as typeof fetch;
    const failed = await testLineOaConnection({ accessToken: 'bad-token' });
    expect(failed.ok).toBe(false);
    expect(failed.status).toBe(401);
    expect(failed.error).toContain('Invalid channel access token');
  });

  it('dispatches LINE_OA and auto-upgrades LINE_NOTIFY via org LINE OA channel', async () => {
    await saveOrgLineChannel('org-1', {
      channelSecret: 'secret-org-1-abcdef',
      channelAccessToken: 'token-org-1-uvwxyz',
      defaultTargetId: 'Cgroup-org-1',
      isActive: true,
    });

    const pushedBodies: Array<{ auth: string; body: any }> = [];
    globalThis.fetch = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      if (String(url) === 'https://api.line.me/v2/bot/message/push') {
        pushedBodies.push({
          auth: (init?.headers as Record<string, string>)?.Authorization || '',
          body: JSON.parse(String(init?.body)),
        });
        return new Response(JSON.stringify({}), { status: 200 });
      }
      throw new Error(`Unexpected fetch ${url}`);
    }) as typeof fetch;

    const r1 = await dispatchNotification({
      channel: 'LINE_OA',
      orgId: 'org-1',
      eventType: 'LOW_STOCK',
      title: 'สต็อกใกล้หมด',
      message: 'SKU-001 เหลือ 3 ชิ้น',
    });
    expect(r1.success).toBe(true);
    expect(r1.channel).toBe('LINE_OA');
    expect(r1.status).toBe('SENT');

    // Legacy LINE_NOTIFY automatically routes through LINE OA when org has it configured
    const r2 = await dispatchNotification({
      channel: 'LINE_NOTIFY',
      orgId: 'org-1',
      eventType: 'IOT_TEMP_ALERT',
      title: 'อุณหภูมิสูงเกินเกณฑ์',
      message: '-12°C',
    });
    expect(r2.success).toBe(true);
    expect(r2.channel).toBe('LINE_OA');
    expect(r2.status).toBe('SENT');

    expect(pushedBodies).toHaveLength(2);
    expect(pushedBodies[0].auth).toBe('Bearer token-org-1-uvwxyz');
    expect(pushedBodies[0].body.to).toBe('Cgroup-org-1');

    // Unconfigured org safely falls back to MOCK_STAGING
    const r3 = await dispatchNotification({
      channel: 'LINE_OA',
      orgId: 'org-unconfigured',
      eventType: 'LOW_STOCK',
      title: 'Test',
      message: 'Fallback',
    });
    expect(r3.success).toBe(true);
    expect(r3.channel).toBe('MOCK_STAGING');
    expect(r3.status).toBe('SIMULATED');
  });

  it('never leaks raw credentials in /api/org/line-oa responses and verifies webhook signature + replies Group ID', async () => {
    state.sessionUser = { id: 'u-1', role: 'Admin', orgId: 'org-1' };
    const secret = 'secret-never-leak-987654';
    const token = 'token-never-leak-123456';

    const putRes = await putOrgLineOa(
      new Request('http://localhost/api/org/line-oa', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          channelSecret: secret,
          channelAccessToken: token,
          defaultTargetId: 'C111222333',
        }),
      }),
    );
    expect(putRes.status).toBe(200);
    const putText = await putRes.text();
    expect(putText).not.toContain(secret);
    expect(putText).not.toContain(token);
    const putJson = JSON.parse(putText);
    expect(putJson.channel.webhookPath).toMatch(/^\/api\/line\/webhook\/.+/);

    const getRes = await getOrgLineOa(new Request('http://localhost/api/org/line-oa'));
    expect(getRes.status).toBe(200);
    const getText = await getRes.text();
    expect(getText).not.toContain(secret);
    expect(getText).not.toContain(token);
    const getJson = JSON.parse(getText);
    expect(getJson.secretHint).toBe('secr••••7654');
    expect(getJson.tokenHint).toBe('toke••••3456');

    const stored = await getOrgLineChannel('org-1', 1);
    const webhookToken = stored!.webhookToken!;

    // Reject invalid webhook signature
    const webhookBody = JSON.stringify({
      events: [
        {
          type: 'message',
          replyToken: 'reply-tok-1',
          source: { type: 'group', groupId: 'Cgroup-xyz-999' },
          message: { type: 'text', text: 'ขอ ID' },
        },
      ],
    });

    const badSigRes = await postLineWebhook(
      new Request(`http://localhost/api/line/webhook/${webhookToken}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-line-signature': 'invalid-signature',
        },
        body: webhookBody,
      }),
      { params: Promise.resolve({ webhookToken }) },
    );
    expect(badSigRes.status).toBe(401);

    // Accept valid signature and reply with Group ID
    const replies: any[] = [];
    globalThis.fetch = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      if (String(url) === 'https://api.line.me/v2/bot/message/reply') {
        replies.push(JSON.parse(String(init?.body)));
        return new Response(JSON.stringify({}), { status: 200 });
      }
      if (String(url) === 'https://api.line.me/v2/bot/info') {
        return new Response(
          JSON.stringify({ displayName: 'WMS Bot', basicId: '@wmsbot' }),
          { status: 200 },
        );
      }
      throw new Error(`Unexpected fetch ${url}`);
    }) as typeof fetch;

    const validSig = createHmac('sha256', secret).update(webhookBody).digest('base64');
    const okWebhookRes = await postLineWebhook(
      new Request(`http://localhost/api/line/webhook/${webhookToken}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-line-signature': validSig,
        },
        body: webhookBody,
      }),
      { params: Promise.resolve({ webhookToken }) },
    );
    expect(okWebhookRes.status).toBe(200);
    const webhookJson = await okWebhookRes.json();
    expect(webhookJson.replied).toBe(1);
    expect(replies).toHaveLength(1);
    expect(replies[0].replyToken).toBe('reply-tok-1');
    expect(replies[0].messages[0].text).toContain('Cgroup-xyz-999');

    // Test POST /api/org/line-oa without push
    const postTestRes = await postOrgLineOa(
      new Request('http://localhost/api/org/line-oa', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sendTestMessage: false }),
      }),
    );
    expect(postTestRes.status).toBe(200);
    const postTestJson = await postTestRes.json();
    expect(postTestJson.success).toBe(true);
    expect(postTestJson.botInfo.displayName).toBe('WMS Bot');
  });
});
