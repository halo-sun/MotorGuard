/**
 * Vercel serverless function — the only place the Telegram bot token lives.
 *
 * The browser never receives TELEGRAM_BOT_TOKEN. The site calls this endpoint
 * with its Supabase access token; the function checks the caller is an ADMIN
 * and talks to api.telegram.org on the server.
 *
 * Environment variables (Vercel → Project → Settings → Environment Variables):
 *   TELEGRAM_BOT_TOKEN   token from @BotFather
 *   TELEGRAM_CHAT_ID     chat/channel that should receive the alerts
 *   SUPABASE_URL / VITE_SUPABASE_URL
 *   SUPABASE_ANON_KEY / VITE_SUPABASE_ANON_KEY
 *
 * Actions (POST JSON):
 *   { "action": "status" }              -> { ok, configured, chatIdMasked }   (no auth)
 *   { "action": "verify" }              -> { ok, botName, botUsername }       (ADMIN)
 *   { "action": "send", "text": "..." } -> { ok, messageId }                  (ADMIN)
 */

const SUPABASE_URL =
  process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || 'https://ljvwijsvutoizclneygn.supabase.co';
// Publishable key: safe to ship, it only identifies the project.
const SUPABASE_ANON_KEY =
  process.env.SUPABASE_ANON_KEY ||
  process.env.VITE_SUPABASE_ANON_KEY ||
  'sb_publishable_skHIWSNcEMikSjv8SMuf0w_VQULv2dT';

const BOT_TOKEN = process.env.TELEGRAM_BOT_TOKEN || '';
const CHAT_ID = process.env.TELEGRAM_CHAT_ID || '';
const TELEGRAM_API = 'https://api.telegram.org';

const CONFIGURED = Boolean(BOT_TOKEN && CHAT_ID);
const NOT_CONFIGURED_ERROR =
  'Telegram is not configured on the server. Set TELEGRAM_BOT_TOKEN and TELEGRAM_CHAT_ID in Vercel and redeploy.';

function maskChatId(chatId: string): string {
  if (!chatId) return '—';
  return `***${chatId.slice(-4)}`;
}

interface Caller {
  app_metadata?: { role?: string };
  user_metadata?: { role?: string };
  email?: string;
}

async function getCaller(authorization: string | undefined): Promise<Caller | null> {
  if (!authorization || !authorization.startsWith('Bearer ')) return null;
  const accessToken = authorization.slice('Bearer '.length).trim();
  if (!accessToken) return null;

  try {
    const response = await fetch(`${SUPABASE_URL}/auth/v1/user`, {
      headers: {
        apikey: SUPABASE_ANON_KEY,
        Authorization: `Bearer ${accessToken}`,
      },
    });
    if (!response.ok) return null;
    return (await response.json()) as Caller;
  } catch {
    return null;
  }
}

async function telegram(path: string, init?: RequestInit): Promise<{ ok: boolean; status: number; result?: any; description?: string }> {
  const response = await fetch(`${TELEGRAM_API}/bot${BOT_TOKEN}/${path}`, init);
  const body: any = await response.json().catch(() => ({}));
  return {
    ok: response.ok && body?.ok === true,
    status: response.status,
    result: body?.result,
    description: body?.description,
  };
}

function readBody(req: any): Record<string, any> {
  const raw = req?.body;
  if (!raw) return {};
  if (typeof raw === 'string') {
    try {
      return JSON.parse(raw);
    } catch {
      return {};
    }
  }
  return raw;
}

export default async function handler(req: any, res: any) {
  if (req.method !== 'POST') {
    res.status(405).json({ ok: false, error: 'Use POST.' });
    return;
  }

  const body = readBody(req);
  const action = String(body.action ?? '');

  if (action === 'status') {
    res.status(200).json({ ok: true, configured: CONFIGURED, chatIdMasked: maskChatId(CHAT_ID) });
    return;
  }

  const caller = await getCaller(req.headers?.authorization);
  if (!caller) {
    res.status(401).json({ ok: false, error: 'Sign in again to use Telegram notifications.' });
    return;
  }

  const role = caller.app_metadata?.role ?? caller.user_metadata?.role;
  if (role !== 'ADMIN') {
    res.status(403).json({ ok: false, error: 'Only administrators can send Telegram notifications.' });
    return;
  }

  if (!CONFIGURED) {
    res.status(503).json({ ok: false, error: NOT_CONFIGURED_ERROR });
    return;
  }

  if (action === 'verify') {
    const me = await telegram('getMe');
    if (!me.ok) {
      res.status(502).json({ ok: false, error: me.description || `Telegram rejected the bot token (${me.status}).` });
      return;
    }
    res.status(200).json({
      ok: true,
      botName: me.result?.first_name ?? '',
      botUsername: me.result?.username ?? '',
      chatIdMasked: maskChatId(CHAT_ID),
    });
    return;
  }

  if (action === 'send') {
    const text = String(body.text ?? '').trim();
    if (!text) {
      res.status(400).json({ ok: false, error: 'Message text is required.' });
      return;
    }

    const sent = await telegram('sendMessage', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: CHAT_ID,
        text,
        disable_web_page_preview: true,
      }),
    });

    if (!sent.ok) {
      res.status(502).json({
        ok: false,
        error: sent.description || `Telegram delivery failed (${sent.status}).`,
      });
      return;
    }

    res.status(200).json({ ok: true, messageId: sent.result?.message_id ?? null });
    return;
  }

  res.status(400).json({ ok: false, error: `Unknown action "${action}".` });
}
