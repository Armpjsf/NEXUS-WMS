import { NextResponse } from 'next/server';
import {
  getLineChannelByWebhookToken,
  replyLineOaMessage,
  verifyLineSignature,
} from '@/lib/notifications/lineOa';
import { errorMessage } from '@/lib/errors';

export const dynamic = 'force-dynamic';

interface LineWebhookEvent {
  type?: string;
  replyToken?: string;
  source?: {
    type?: 'user' | 'group' | 'room';
    userId?: string;
    groupId?: string;
    roomId?: string;
  };
  message?: {
    type?: string;
    text?: string;
  };
}

function isIdLookupCommand(text: string): boolean {
  const normalized = text.trim().toLowerCase().replace(/\s+/g, ' ');
  return normalized === 'ขอ id' || normalized === 'ขอid' || normalized === 'myid';
}

function resolveEventTarget(source?: LineWebhookEvent['source']): {
  targetId: string;
  label: string;
} | null {
  if (!source) return null;
  if (source.type === 'group' && source.groupId) {
    return { targetId: source.groupId, label: 'Group ID' };
  }
  if (source.type === 'room' && source.roomId) {
    return { targetId: source.roomId, label: 'Room ID' };
  }
  if (source.type === 'user' && source.userId) {
    return { targetId: source.userId, label: 'User ID' };
  }
  const fallback = source.groupId || source.roomId || source.userId;
  if (!fallback) return null;
  return {
    targetId: fallback,
    label: source.groupId ? 'Group ID' : source.roomId ? 'Room ID' : 'User ID',
  };
}

export async function GET() {
  return NextResponse.json({ ok: true, status: 'LINE OA webhook endpoint ready' });
}

export async function POST(
  request: Request,
  context: { params: Promise<{ webhookToken: string }> },
) {
  try {
    const { webhookToken } = await context.params;
    const channel = await getLineChannelByWebhookToken(webhookToken);
    if (!channel || !channel.isActive || !channel.channelSecret) {
      return NextResponse.json(
        { ok: false, error: 'Webhook channel not found or inactive' },
        { status: 404 },
      );
    }

    const rawBody = await request.text();
    const signature = request.headers.get('x-line-signature');
    if (!verifyLineSignature(rawBody, signature, channel.channelSecret)) {
      return NextResponse.json({ ok: false, error: 'Invalid LINE signature' }, { status: 401 });
    }

    let parsed: { events?: LineWebhookEvent[] };
    try {
      parsed = JSON.parse(rawBody || '{}');
    } catch {
      return NextResponse.json({ ok: false, error: 'Invalid JSON payload' }, { status: 400 });
    }

    const events = Array.isArray(parsed.events) ? parsed.events : [];
    let repliedCount = 0;

    for (const event of events) {
      if (event?.type !== 'message' || event?.message?.type !== 'text') continue;
      const text = String(event.message.text || '');
      if (!isIdLookupCommand(text)) continue;

      const resolvedTarget = resolveEventTarget(event.source);
      if (!event.replyToken || !resolvedTarget || !channel.channelAccessToken) continue;

      const replyText = [
        `🆔 ${resolvedTarget.label} สำหรับตั้งค่า NEXUS WMS:`,
        resolvedTarget.targetId,
        '',
        'นำรหัสนี้ไปวางในช่อง "Target / Group ID" ที่หน้า ตั้งค่าองค์กร > เชื่อมต่อ LINE OA ได้เลยครับ',
      ].join('\n');

      const res = await replyLineOaMessage({
        accessToken: channel.channelAccessToken,
        replyToken: event.replyToken,
        text: replyText,
      });
      if (res.ok) repliedCount += 1;
    }

    return NextResponse.json({
      ok: true,
      processed: events.length,
      replied: repliedCount,
    });
  } catch (error) {
    return NextResponse.json({ ok: false, error: errorMessage(error) }, { status: 500 });
  }
}
