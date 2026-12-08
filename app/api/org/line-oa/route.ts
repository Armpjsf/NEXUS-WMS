import { NextResponse } from 'next/server';
import { requireManagement } from '@/lib/apiAuth';
import { getOrg } from '@/lib/data/org';
import { errorMessage } from '@/lib/errors';
import {
  getOrgLineChannel,
  recordOrgLineTestResult,
  saveOrgLineChannel,
  testLineOaConnection,
  toPublicLineChannelInfo,
  type LineBotSlot,
} from '@/lib/notifications/lineOa';

export const dynamic = 'force-dynamic';

function parseBotSlot(raw: unknown): LineBotSlot {
  return Number(raw) === 2 ? 2 : 1;
}

export async function GET(request: Request) {
  try {
    const guard = await requireManagement();
    if (guard.error) return guard.error;

    const { searchParams } = new URL(request.url);
    const botSlot = parseBotSlot(searchParams.get('botSlot'));
    const channel = await getOrgLineChannel(guard.user.orgId, botSlot);
    const publicInfo = toPublicLineChannelInfo(channel, guard.user.orgId, botSlot);

    return NextResponse.json({
      success: true,
      ...publicInfo,
    });
  } catch (error) {
    return NextResponse.json({ error: errorMessage(error) }, { status: 500 });
  }
}

export async function PUT(request: Request) {
  try {
    const guard = await requireManagement();
    if (guard.error) return guard.error;

    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    const botSlot = parseBotSlot(body.botSlot);

    const saved = await saveOrgLineChannel(guard.user.orgId, {
      botSlot,
      channelSecret: typeof body.channelSecret === 'string' ? body.channelSecret : undefined,
      channelAccessToken:
        typeof body.channelAccessToken === 'string' ? body.channelAccessToken : undefined,
      defaultTargetId:
        typeof body.defaultTargetId === 'string' || body.defaultTargetId === null
          ? body.defaultTargetId
          : undefined,
      isActive: typeof body.isActive === 'boolean' ? body.isActive : undefined,
      regenerateWebhookToken: Boolean(body.regenerateWebhookToken),
    });

    return NextResponse.json({
      success: true,
      channel: saved,
    });
  } catch (error) {
    const message = errorMessage(error);
    const status = message.includes('กรุณากรอก') ? 400 : 500;
    return NextResponse.json({ error: message }, { status });
  }
}

export async function POST(request: Request) {
  try {
    const guard = await requireManagement();
    if (guard.error) return guard.error;

    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    const botSlot = parseBotSlot(body.botSlot);
    const storedChannel = await getOrgLineChannel(guard.user.orgId, botSlot);

    const overrideToken =
      typeof body.channelAccessToken === 'string' ? body.channelAccessToken.trim() : '';
    const accessToken = overrideToken || storedChannel?.channelAccessToken || '';

    if (!accessToken) {
      return NextResponse.json(
        { success: false, error: 'กรุณากรอก Channel Access Token ก่อนทดสอบการเชื่อมต่อ' },
        { status: 400 },
      );
    }

    const sendTestMessage = body.sendTestMessage !== false;
    const rawTarget =
      typeof body.defaultTargetId === 'string'
        ? body.defaultTargetId.trim()
        : storedChannel?.defaultTargetId?.trim() || '';
    const targetId = sendTestMessage && rawTarget ? rawTarget : undefined;

    const org = await getOrg(guard.user.orgId).catch(() => null);
    const testResult = await testLineOaConnection({
      accessToken,
      targetId,
      orgName: org?.name,
      testMessage: typeof body.testMessage === 'string' ? body.testMessage : undefined,
    });

    if (storedChannel?.source === 'db') {
      await recordOrgLineTestResult(
        guard.user.orgId,
        botSlot,
        testResult,
        !overrideToken,
      ).catch(() => {});
    }

    const status = testResult.ok ? 200 : testResult.status >= 400 && testResult.status < 500 ? 400 : 502;
    return NextResponse.json(
      {
        success: testResult.ok,
        botInfo: testResult.botInfo || null,
        pushSent: testResult.pushSent,
        error: testResult.error || null,
      },
      { status },
    );
  } catch (error) {
    return NextResponse.json({ success: false, error: errorMessage(error) }, { status: 500 });
  }
}
