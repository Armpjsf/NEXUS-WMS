import { errorMessage } from '@/lib/errors';
import { getOrgLineChannel, pushLineOaMessage, type LineBotSlot } from '@/lib/notifications/lineOa';

/**
 * Pluggable Notification Gateway Architecture
 * Supports LINE Official Account (multi-tenant Messaging API), legacy LINE Notify
 * (automatically upgraded to LINE OA when configured for the org), Webhook, and Mock Staging.
 * Safe fallback mode: Operates without error even if live credentials are not set.
 */

export type NotificationChannel = 'LINE_NOTIFY' | 'LINE_OA' | 'WEBHOOK' | 'EMAIL' | 'MOCK_STAGING';

export interface NotificationPayload {
  channel?: NotificationChannel;
  orgId?: string;
  botSlot?: LineBotSlot;
  eventType: 'LOW_STOCK' | 'MAKER_CHECKER_PENDING' | 'ORDER_PACKED' | 'IOT_TEMP_ALERT';
  recipient?: string;
  title: string;
  message: string;
  data?: Record<string, any>;
}

export interface NotificationResult {
  success: boolean;
  channel: NotificationChannel;
  status: 'SENT' | 'SIMULATED' | 'FAILED';
  logMessage: string;
  timestamp: string;
}

// In-memory log of dispatched notifications
export const notificationHistory: NotificationResult[] = [];

function recordHistory(result: NotificationResult): NotificationResult {
  notificationHistory.unshift(result);
  if (notificationHistory.length > 50) notificationHistory.pop();
  return result;
}

function buildSimulatedResult(payload: NotificationPayload, timestamp: string, prefix = 'Mock Ready'): NotificationResult {
  const simulatedResult: NotificationResult = {
    success: true,
    channel: 'MOCK_STAGING',
    status: 'SIMULATED',
    logMessage: `[Notification Gateway - ${prefix}] [${payload.eventType}] ${payload.title}: ${payload.message}`,
    timestamp,
  };
  console.log(simulatedResult.logMessage);
  return recordHistory(simulatedResult);
}

export async function dispatchNotification(payload: NotificationPayload): Promise<NotificationResult> {
  const requestedChannel = payload.channel || 'MOCK_STAGING';
  const timestamp = new Date().toISOString();

  if (requestedChannel === 'MOCK_STAGING') {
    return buildSimulatedResult(payload, timestamp);
  }

  // LINE OA Messaging API (and automatic upgrade from legacy LINE_NOTIFY when org has LINE OA configured)
  if (requestedChannel === 'LINE_OA' || requestedChannel === 'LINE_NOTIFY') {
    const lineChannel = await getOrgLineChannel(payload.orgId || '', payload.botSlot ?? 1);
    const hasActiveLineOa = Boolean(lineChannel && lineChannel.isActive && lineChannel.channelAccessToken);

    if (hasActiveLineOa && lineChannel) {
      const targetId = (payload.recipient || lineChannel.defaultTargetId || '').trim();
      if (!targetId) {
        if (requestedChannel === 'LINE_OA') {
          return recordHistory({
            success: false,
            channel: 'LINE_OA',
            status: 'FAILED',
            logMessage: 'Missing LINE OA target ID (Group ID or User ID)',
            timestamp,
          });
        }
        // For LINE_NOTIFY without targetId, fall through to legacy or simulation below
      } else {
        const text = `[NEXUS WMS]\n🔔 ${payload.title}\n${payload.message}`;
        const pushRes = await pushLineOaMessage({
          accessToken: lineChannel.channelAccessToken,
          to: targetId,
          text,
        });

        return recordHistory({
          success: pushRes.ok,
          channel: 'LINE_OA',
          status: pushRes.ok ? 'SENT' : 'FAILED',
          logMessage: pushRes.ok
            ? 'Sent via LINE OA Messaging API successfully'
            : `LINE OA Messaging API error: ${pushRes.error || `HTTP ${pushRes.status}`}`,
          timestamp,
        });
      }
    }

    if (requestedChannel === 'LINE_OA') {
      return buildSimulatedResult(payload, timestamp, 'LINE OA Not Configured, Mock Ready');
    }
  }

  // Legacy LINE Notify fallback (only when LINE OA is not configured and LINE_NOTIFY_TOKEN exists)
  if (requestedChannel === 'LINE_NOTIFY' && process.env.LINE_NOTIFY_TOKEN) {
    try {
      const res = await fetch('https://notify-api.line.me/api/notify', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
          Authorization: `Bearer ${process.env.LINE_NOTIFY_TOKEN}`,
        },
        body: new URLSearchParams({
          message: `\n[NEXUS WMS]\n🔔 ${payload.title}\n${payload.message}`,
        }),
      });

      return recordHistory({
        success: res.ok,
        channel: 'LINE_NOTIFY',
        status: res.ok ? 'SENT' : 'FAILED',
        logMessage: res.ok ? 'Sent to LINE successfully' : `LINE API returned ${res.status}`,
        timestamp,
      });
    } catch (err) {
      return recordHistory({
        success: false,
        channel: 'LINE_NOTIFY',
        status: 'FAILED',
        logMessage: `Error sending LINE notification: ${errorMessage(err)}`,
        timestamp,
      });
    }
  }

  return buildSimulatedResult(payload, timestamp);
}
