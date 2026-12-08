'use client';

import { useState, useEffect, useCallback } from 'react';
import toast from 'react-hot-toast';
import {
  MessageSquare,
  Copy,
  Check,
  Loader2,
  Save,
  Send,
  PlugZap,
  CheckCircle2,
  AlertTriangle,
  RefreshCw,
  Eye,
  EyeOff,
} from 'lucide-react';
import { errorMessage } from '@/lib/errors';

interface LineOaPublicState {
  configured: boolean;
  source: 'db' | 'env' | 'none';
  botSlot: 1 | 2;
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
}

interface BotPreview {
  displayName?: string | null;
  pictureUrl?: string | null;
  basicId?: string | null;
}

export function LineOaSettingsCard() {
  const [state, setState] = useState<LineOaPublicState | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [testingConn, setTestingConn] = useState(false);
  const [sendingTest, setSendingTest] = useState(false);
  const [copiedWebhook, setCopiedWebhook] = useState(false);

  const [channelSecret, setChannelSecret] = useState('');
  const [channelAccessToken, setChannelAccessToken] = useState('');
  const [defaultTargetId, setDefaultTargetId] = useState('');
  const [isActive, setIsActive] = useState(true);
  const [showSecret, setShowSecret] = useState(false);
  const [showToken, setShowToken] = useState(false);
  const [liveBotPreview, setLiveBotPreview] = useState<BotPreview | null>(null);
  const [origin, setOrigin] = useState('');

  useEffect(() => {
    if (typeof window !== 'undefined') {
      setOrigin(window.location.origin);
    }
  }, []);

  const loadConfig = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/org/line-oa', { cache: 'no-store' });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'โหลดข้อมูล LINE OA ไม่สำเร็จ');
      setState(data);
      setDefaultTargetId(data.defaultTargetId || '');
      setIsActive(data.isActive !== false);
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadConfig();
  }, [loadConfig]);

  const webhookFullUrl = state?.webhookPath
    ? `${origin || ''}${state.webhookPath}`
    : '';

  const copyWebhookUrl = async () => {
    if (!webhookFullUrl) return;
    try {
      await navigator.clipboard.writeText(webhookFullUrl);
      setCopiedWebhook(true);
      toast.success('คัดลอก Webhook URL แล้ว');
      setTimeout(() => setCopiedWebhook(false), 2000);
    } catch {
      toast.error('ไม่สามารถคัดลอกได้ กรุณาคัดลอกด้วยตนเอง');
    }
  };

  const handleSave = async (regenerateWebhookToken = false) => {
    if (
      !regenerateWebhookToken &&
      !state?.hasChannelSecret &&
      !channelSecret.trim()
    ) {
      toast.error('กรุณากรอก Channel Secret');
      return;
    }
    if (
      !regenerateWebhookToken &&
      !state?.hasChannelAccessToken &&
      !channelAccessToken.trim()
    ) {
      toast.error('กรุณากรอก Channel Access Token');
      return;
    }

    setSaving(true);
    try {
      const res = await fetch('/api/org/line-oa', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          botSlot: 1,
          ...(channelSecret.trim() ? { channelSecret: channelSecret.trim() } : {}),
          ...(channelAccessToken.trim()
            ? { channelAccessToken: channelAccessToken.trim() }
            : {}),
          defaultTargetId: defaultTargetId.trim() || null,
          isActive,
          regenerateWebhookToken,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'บันทึกไม่สำเร็จ');
      setState(json.channel);
      setChannelSecret('');
      setChannelAccessToken('');
      toast.success(
        regenerateWebhookToken
          ? 'สร้าง Webhook URL ใหม่และบันทึกแล้ว'
          : 'บันทึกการตั้งค่า LINE OA แล้ว',
      );
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  const handleTest = async (sendTestMessage: boolean) => {
    const tokenOverride = channelAccessToken.trim();
    if (!tokenOverride && !state?.hasChannelAccessToken) {
      toast.error('กรุณากรอก Channel Access Token ก่อนทดสอบ');
      return;
    }
    if (sendTestMessage && !defaultTargetId.trim() && !state?.defaultTargetId) {
      toast.error('กรุณากรอก Target / Group ID ก่อนส่งข้อความทดสอบ');
      return;
    }

    if (sendTestMessage) setSendingTest(true);
    else setTestingConn(true);

    try {
      const res = await fetch('/api/org/line-oa', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          botSlot: 1,
          ...(tokenOverride ? { channelAccessToken: tokenOverride } : {}),
          ...(defaultTargetId.trim() ? { defaultTargetId: defaultTargetId.trim() } : {}),
          sendTestMessage,
        }),
      });
      const json = await res.json();
      if (json.botInfo) {
        setLiveBotPreview({
          displayName: json.botInfo.displayName,
          pictureUrl: json.botInfo.pictureUrl,
          basicId: json.botInfo.basicId,
        });
      }
      if (!res.ok || !json.success) {
        throw new Error(json.error || 'ทดสอบการเชื่อมต่อ LINE OA ไม่สำเร็จ');
      }
      toast.success(
        sendTestMessage
          ? `ส่งข้อความทดสอบผ่านบอท "${json.botInfo?.displayName || 'LINE OA'}" สำเร็จ!`
          : `เชื่อมต่อบอท "${json.botInfo?.displayName || 'LINE OA'}" สำเร็จ!`,
      );
      if (!tokenOverride) {
        await loadConfig();
      }
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setTestingConn(false);
      setSendingTest(false);
    }
  };

  const displayBotName = liveBotPreview?.displayName ?? state?.botName;
  const displayBotPicture = liveBotPreview?.pictureUrl ?? state?.botPictureUrl;
  const displayBotBasicId = liveBotPreview?.basicId ?? state?.botBasicId;

  return (
    <div className="nx-glass-card p-6 space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200/70 pb-3">
        <div className="flex items-center gap-2">
          <MessageSquare className="w-4 h-4 text-emerald-600" />
          <h2 className="text-base font-bold text-slate-900">
            4. เชื่อมต่อ LINE OA (Messaging API)
          </h2>
        </div>

        {!loading && state && (
          <span
            className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[11px] font-semibold border ${
              state.configured && state.isActive
                ? 'bg-emerald-500/12 border-emerald-500/25 text-emerald-800'
                : state.configured
                  ? 'bg-amber-500/12 border-amber-500/25 text-amber-800'
                  : 'bg-slate-100 border-slate-200 text-slate-600'
            }`}
          >
            {state.configured && state.isActive ? (
              <>
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                {state.source === 'env' ? 'พร้อมใช้งาน (Env Fallback)' : 'เชื่อมต่อแล้ว'}
              </>
            ) : state.configured ? (
              <>
                <AlertTriangle className="w-3.5 h-3.5 text-amber-600" />
                ปิดใช้งานชั่วคราว
              </>
            ) : (
              'ยังไม่ตั้งค่า'
            )}
          </span>
        )}
      </div>

      {loading ? (
        <div className="py-8 flex items-center justify-center text-slate-500 text-sm gap-2">
          <Loader2 className="w-4 h-4 animate-spin" /> กำลังโหลดการตั้งค่า LINE OA...
        </div>
      ) : (
        <>
          {/* 4-Step Guided Setup */}
          <div className="rounded-2xl bg-emerald-500/8 border border-emerald-500/20 p-4 space-y-2">
            <div className="text-xs font-bold text-emerald-900 uppercase tracking-wider">
              คู่มือเชื่อมต่อ LINE OA ด้วยตนเอง (4 ขั้นตอนแทนที่ LINE Notify)
            </div>
            <ol className="text-xs text-slate-700 space-y-1.5 list-decimal list-inside leading-relaxed">
              <li>
                เข้า{' '}
                <span className="font-semibold text-slate-900">LINE Developers Console</span>{' '}
                สร้าง Messaging API Channel แล้วนำ{' '}
                <span className="font-semibold">Channel Secret</span> และ{' '}
                <span className="font-semibold">Channel Access Token</span> มากรอกด้านล่างแล้วกดบันทึก
              </li>
              <li>
                คัดลอก <span className="font-semibold text-slate-900">Webhook URL</span>{' '}
                ด้านล่างไปวางใน Messaging API &gt; Webhook settings ของ LINE แล้วเปิด{' '}
                <span className="font-semibold">Use webhook</span>
              </li>
              <li>
                เชิญบอท LINE OA เข้ากลุ่มแจ้งเตือนคลังสินค้า (หรือแชทส่วนตัว) แล้วพิมพ์{' '}
                <code className="px-1.5 py-0.5 rounded bg-white border border-emerald-200 font-mono font-bold text-emerald-800">
                  ขอ ID
                </code>{' '}
                หรือ{' '}
                <code className="px-1.5 py-0.5 rounded bg-white border border-emerald-200 font-mono font-bold text-emerald-800">
                  myid
                </code>{' '}
                บอทจะตอบกลับรหัส Group/User ID ให้อัตโนมัติ
              </li>
              <li>
                นำ ID ที่ได้มาวางในช่อง <span className="font-semibold">Target / Group ID</span>{' '}
                แล้วกดบันทึกและส่งข้อความทดสอบ
              </li>
            </ol>
          </div>

          {/* Bot Profile Preview */}
          {(displayBotName || displayBotPicture || state?.lastTestError) && (
            <div className="flex items-center justify-between gap-4 p-4 rounded-2xl bg-white/80 border border-slate-200/80">
              <div className="flex items-center gap-3.5 min-w-0">
                <div className="w-12 h-12 rounded-full bg-emerald-500/10 border border-emerald-500/25 overflow-hidden grid place-items-center shrink-0">
                  {displayBotPicture ? (
                    <img
                      src={displayBotPicture}
                      alt={displayBotName || 'LINE OA Bot'}
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <MessageSquare className="w-5 h-5 text-emerald-600" />
                  )}
                </div>
                <div className="min-w-0">
                  <div className="text-sm font-bold text-slate-900 truncate">
                    {displayBotName || 'LINE OA Bot'}
                  </div>
                  <div className="text-xs text-slate-500 font-mono truncate">
                    {displayBotBasicId || 'LINE Messaging API'}
                  </div>
                  {state?.lastTestError && (
                    <div className="text-[11px] text-rose-600 mt-0.5 truncate">
                      ล่าสุดผิดพลาด: {state.lastTestError}
                    </div>
                  )}
                </div>
              </div>
              {state?.lastTestedAt && (
                <div className="text-right shrink-0 hidden sm:block">
                  <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                    ทดสอบล่าสุด
                  </div>
                  <div className="text-xs font-medium text-slate-600 tabular-nums">
                    {new Date(state.lastTestedAt).toLocaleString('th-TH')}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Webhook URL */}
          <div className="p-3.5 rounded-2xl bg-slate-50/80 border border-slate-200/80 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <label className="text-xs font-bold text-slate-600 uppercase tracking-wider">
                Webhook URL (นำไปวางใน LINE Developers Console)
              </label>
              {state?.source === 'db' && state.webhookPath && (
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => {
                    if (
                      confirm(
                        'สร้าง Webhook URL ใหม่? คุณจะต้องอัปเดต URL ใหม่ใน LINE Developers Console ด้วย',
                      )
                    ) {
                      handleSave(true);
                    }
                  }}
                  className="inline-flex items-center gap-1 text-[11px] font-semibold text-slate-500 hover:text-slate-800"
                >
                  <RefreshCw className="w-3 h-3" /> สร้าง URL ใหม่
                </button>
              )}
            </div>
            <div className="flex flex-col sm:flex-row gap-2">
              <input
                readOnly
                value={
                  webhookFullUrl ||
                  'จะถูกสร้างให้อัตโนมัติหลังบันทึก Channel Secret & Access Token ครั้งแรก'
                }
                className="flex-1 bg-white border border-slate-200/80 rounded-xl px-3.5 py-2 text-xs font-mono text-slate-700 outline-none"
              />
              <button
                type="button"
                disabled={!webhookFullUrl}
                onClick={copyWebhookUrl}
                className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl bg-white hover:bg-slate-100 border border-slate-200/90 text-xs font-semibold text-slate-700 disabled:opacity-40 transition-colors shrink-0"
              >
                {copiedWebhook ? (
                  <>
                    <Check className="w-3.5 h-3.5 text-emerald-600" /> คัดลอกแล้ว
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5 text-sky-600" /> Copy Webhook URL
                  </>
                )}
              </button>
            </div>
          </div>

          {/* Credentials & Target ID */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-sm">
            <div>
              <label className="text-xs font-bold text-slate-600 uppercase tracking-wider block mb-1.5">
                Channel Secret
              </label>
              <div className="relative">
                <input
                  type={showSecret ? 'text' : 'password'}
                  value={channelSecret}
                  onChange={(e) => setChannelSecret(e.target.value)}
                  autoComplete="off"
                  placeholder={
                    state?.secretHint
                      ? `บันทึกแล้ว (${state.secretHint}) — เว้นว่างหากไม่เปลี่ยน`
                      : 'วาง Channel Secret จาก LINE Developers'
                  }
                  className="w-full bg-white/90 border border-slate-200/80 rounded-xl pl-3.5 pr-10 py-2.5 text-xs font-mono text-slate-900 outline-none focus:border-emerald-500"
                />
                <button
                  type="button"
                  onClick={() => setShowSecret((v) => !v)}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                  aria-label="สลับการแสดง Channel Secret"
                >
                  {showSecret ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            <div>
              <label className="text-xs font-bold text-slate-600 uppercase tracking-wider block mb-1.5">
                Target / Group ID (ปลายทางแจ้งเตือน)
              </label>
              <input
                value={defaultTargetId}
                onChange={(e) => setDefaultTargetId(e.target.value)}
                placeholder="เช่น Cxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx หรือ U..."
                className="w-full bg-white/90 border border-slate-200/80 rounded-xl px-3.5 py-2.5 text-xs font-mono text-slate-900 outline-none focus:border-emerald-500"
              />
            </div>

            <div className="sm:col-span-2">
              <label className="text-xs font-bold text-slate-600 uppercase tracking-wider block mb-1.5">
                Channel Access Token (Long-lived)
              </label>
              <div className="relative">
                <input
                  type={showToken ? 'text' : 'password'}
                  value={channelAccessToken}
                  onChange={(e) => setChannelAccessToken(e.target.value)}
                  autoComplete="off"
                  placeholder={
                    state?.tokenHint
                      ? `บันทึกแล้ว (${state.tokenHint}) — เว้นว่างหากไม่เปลี่ยน`
                      : 'วาง Channel Access Token จากหน้า Messaging API'
                  }
                  className="w-full bg-white/90 border border-slate-200/80 rounded-xl pl-3.5 pr-10 py-2.5 text-xs font-mono text-slate-900 outline-none focus:border-emerald-500"
                />
                <button
                  type="button"
                  onClick={() => setShowToken((v) => !v)}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                  aria-label="สลับการแสดง Channel Access Token"
                >
                  {showToken ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            <div className="sm:col-span-2 flex items-center justify-between pt-1">
              <label className="inline-flex items-center gap-2.5 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={isActive}
                  onChange={(e) => setIsActive(e.target.checked)}
                  className="w-4 h-4 rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
                />
                <span className="text-xs font-semibold text-slate-700">
                  เปิดใช้งานการส่งแจ้งเตือนผ่าน LINE OA สำหรับองค์กรนี้
                </span>
              </label>
            </div>
          </div>

          {/* Actions */}
          <div className="flex flex-wrap items-center justify-end gap-2.5 pt-2 border-t border-slate-200/70">
            <button
              type="button"
              disabled={testingConn || sendingTest || saving}
              onClick={() => handleTest(false)}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-white hover:bg-slate-50 border border-slate-200/90 text-xs font-semibold text-slate-700 shadow-xs disabled:opacity-50 transition-colors"
            >
              {testingConn ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <PlugZap className="w-3.5 h-3.5 text-sky-600" />
              )}
              ทดสอบการเชื่อมต่อ
            </button>

            <button
              type="button"
              disabled={sendingTest || testingConn || saving}
              onClick={() => handleTest(true)}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold shadow-xs disabled:opacity-50 transition-colors"
            >
              {sendingTest ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Send className="w-3.5 h-3.5" />
              )}
              ส่งข้อความทดสอบ
            </button>

            <button
              type="button"
              disabled={saving || testingConn || sendingTest}
              onClick={() => handleSave(false)}
              className="inline-flex items-center gap-1.5 px-5 py-2 rounded-full bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold shadow-sm disabled:opacity-50 transition-colors"
            >
              {saving ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Save className="w-3.5 h-3.5" />
              )}
              บันทึกการตั้งค่า LINE OA
            </button>
          </div>
        </>
      )}
    </div>
  );
}
