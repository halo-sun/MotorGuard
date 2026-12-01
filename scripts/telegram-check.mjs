#!/usr/bin/env node
/**
 * Verifies the Telegram bot credentials from the project .env before deploying.
 * Prints only the bot username and the delivery result — never the token.
 *
 * Usage:
 *   node scripts/telegram-check.mjs
 *
 * Reads TELEGRAM_BOT_TOKEN and TELEGRAM_CHAT_ID from .env at the project root.
 */

import { readFileSync } from 'node:fs';

function readEnv(path = '.env') {
  const values = {};
  let text = '';
  try {
    text = readFileSync(path, 'utf8');
  } catch {
    return values;
  }
  for (const line of text.split('\n')) {
    const match = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (!match) continue;
    values[match[1]] = match[2].replace(/^["']|["']$/g, '').trim();
  }
  return values;
}

const env = readEnv();
const token = env.TELEGRAM_BOT_TOKEN || process.env.TELEGRAM_BOT_TOKEN || '';
const chatId = env.TELEGRAM_CHAT_ID || process.env.TELEGRAM_CHAT_ID || '';
const api = 'https://api.telegram.org';

if (!token) {
  console.error('TELEGRAM_BOT_TOKEN is empty in .env.');
  console.error('Create a bot with @BotFather, then put the token in .env (it is git-ignored).');
  process.exit(1);
}

const me = await fetch(`${api}/bot${token}/getMe`).then((r) => r.json()).catch(() => ({}));
if (!me?.ok) {
  console.error(`Bot token rejected: ${me?.description ?? 'network error'}`);
  process.exit(1);
}
console.log(`Bot token OK: @${me.result.username} (${me.result.first_name})`);

if (!chatId) {
  console.error('TELEGRAM_CHAT_ID is empty in .env.');
  console.error('Send any message to the bot, then read the chat id from https://api.telegram.org/bot<token>/getUpdates.');
  process.exit(1);
}

const message = `MotorGuard connectivity check\n${new Date().toISOString()}`;
const sent = await fetch(`${api}/bot${token}/sendMessage`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ chat_id: chatId, text: message, disable_web_page_preview: true }),
}).then((r) => r.json()).catch(() => ({}));

if (!sent?.ok) {
  console.error(`Send failed: ${sent?.description ?? 'network error'}`);
  process.exit(1);
}

console.log(`Message ${sent.result.message_id} delivered to the configured chat.`);
