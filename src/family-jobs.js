// Runtime side of family awareness: keeps the group log, remembers what matters, and asks after everyone.
import { sendText } from "./zalo.js";
import { logEvent, addNote, listNotes } from "./db.js";
import { botById, botEnv } from "./bots.js";
import { vnClock } from "./weatherwatch.js";
import { complete } from "./brain.js";
import { norm } from "./chitchat.js";
import {
  checkinMinute, checkinDue, checkinToday, formatLog, parseFacts, factNote,
  EXTRACT_PROMPT, extractUser, CHECKIN_PROMPT, checkinUser, parseCheckinToggle,
} from "./family.js";

const LOG_KEEP = 300; // lines kept per chat

let ready = false;
async function ensureTables(env) {
  if (ready) return;
  await env.DB.batch([
    env.DB.prepare("CREATE TABLE IF NOT EXISTS chat_log (id INTEGER PRIMARY KEY AUTOINCREMENT, chat_id TEXT NOT NULL, bot TEXT NOT NULL DEFAULT 'main', who TEXT, text TEXT NOT NULL, created_at INTEGER NOT NULL)"),
    env.DB.prepare("CREATE INDEX IF NOT EXISTS chat_log_chat ON chat_log (chat_id, bot, id)"),
    env.DB.prepare("CREATE TABLE IF NOT EXISTS family_subs (chat_id TEXT NOT NULL, bot TEXT NOT NULL DEFAULT 'main', checkins INTEGER NOT NULL DEFAULT 0, last_day TEXT, last_extract_id INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (chat_id, bot))"),
  ]);
  ready = true;
}

// Every family message in a group is kept, even those not addressed to the bot
export async function logLine(env, { chatId, who, text }) {
  await ensureTables(env);
  const bot = env.BOT_ID || "main";
  await env.DB.batch([
    env.DB.prepare("INSERT INTO chat_log (chat_id, bot, who, text, created_at) VALUES (?, ?, ?, ?, ?)").bind(String(chatId), bot, who || "", String(text).slice(0, 1000), Date.now()),
    env.DB.prepare("DELETE FROM chat_log WHERE chat_id = ? AND bot = ? AND id NOT IN (SELECT id FROM chat_log WHERE chat_id = ? AND bot = ? ORDER BY id DESC LIMIT ?)").bind(String(chatId), bot, String(chatId), bot, LOG_KEEP),
  ]);
}

// Latest lines of a group as a block for the chat prompt (empty outside groups or before anything is logged)
export async function recentLogBlock(env, chatId, limit = 30) {
  await ensureTables(env);
  const { results } = await env.DB.prepare("SELECT who, text FROM chat_log WHERE chat_id = ? AND bot = ? ORDER BY id DESC LIMIT ?")
    .bind(String(chatId), env.BOT_ID || "main", limit)
    .all();
  return formatLog(results);
}

async function getSub(env, chatId, bot) {
  return env.DB.prepare("SELECT * FROM family_subs WHERE chat_id = ? AND bot = ?").bind(String(chatId), bot).first();
}

async function upsertSub(env, chatId, bot, patch) {
  const cur = (await getSub(env, chatId, bot)) || { checkins: 0, last_day: null, last_extract_id: 0 };
  const next = { ...cur, ...patch };
  await env.DB.prepare(
    "INSERT OR REPLACE INTO family_subs (chat_id, bot, checkins, last_day, last_extract_id) VALUES (?, ?, ?, ?, ?)"
  )
    .bind(String(chatId), bot, next.checkins, next.last_day, next.last_extract_id)
    .run();
}

// "bật hỏi thăm" / "tắt hỏi thăm"
export async function handleFamilyToggle(env, { chatId, text }, send) {
  const on = parseCheckinToggle(norm(text));
  if (!on) return false;
  await ensureTables(env);
  await upsertSub(env, chatId, env.BOT_ID || "main", { checkins: on === "on" ? 1 : 0 });
  await send(
    on === "on"
      ? "Đã bật hỏi thăm 🙏 Thỉnh thoảng (khoảng 2–3 buổi một tuần) buổi tối mình sẽ hỏi thăm cả nhà, nhắc việc đang dở nếu có. Muốn tắt gõ \"tắt hỏi thăm\"."
      : "Đã tắt hỏi thăm. Mình vẫn ghi nhớ chuyện trong nhóm và trả lời khi được gọi."
  );
  return true;
}

// Every 30 minutes: read the new group lines and keep what the family would want remembered
export async function runFamilyMemory(env, now = Date.now()) {
  if (!env.DB) return;
  const minute = new Date(now).getUTCMinutes();
  if (minute % 30 !== 0) return;
  await ensureTables(env);
  const { results: chats } = await env.DB.prepare("SELECT chat_id, bot, MAX(id) AS mx FROM chat_log GROUP BY chat_id, bot").all();
  for (const c of chats) {
    const sub = await getSub(env, c.chat_id, c.bot);
    const from = sub?.last_extract_id || 0;
    if (c.mx <= from) continue;
    const { results: rows } = await env.DB.prepare("SELECT who, text FROM chat_log WHERE chat_id = ? AND bot = ? AND id > ? ORDER BY id DESC LIMIT 80")
      .bind(c.chat_id, c.bot, from)
      .all();
    if (rows.length < 4) continue; // wait for a little more conversation
    try {
      const notes = await listNotes(env);
      const raw = await complete(env, EXTRACT_PROMPT, extractUser(formatLog(rows, 5000), notes), { max_tokens: 400, temperature: 0, tier: "simple" });
      for (const f of parseFacts(raw)) await addNote(env, factNote(f), "tự động ghi nhớ");
      await upsertSub(env, c.chat_id, c.bot, { last_extract_id: c.mx });
    } catch (e) {
      await logEvent(env, "family.memory.error", String(e && e.message));
    }
  }
}

// Every minute: in each chat that turned check-ins on, ask after the family once in a while, at a set time in the evening
export async function runFamilyCheckins(env, now = Date.now()) {
  if (!env.DB) return;
  await ensureTables(env);
  const { results: subs } = await env.DB.prepare("SELECT * FROM family_subs WHERE checkins = 1").all();
  if (!subs.length) return;
  const { minutes, day } = vnClock(now);
  for (const s of subs) {
    if (s.last_day === day) continue;
    const benv = botEnv(env, botById(s.bot));
    if (!benv.BOT_TOKEN) continue;
    if (!checkinDue(minutes, checkinMinute(s.chat_id, day))) continue;
    await upsertSub(env, s.chat_id, s.bot, { last_day: day }); // decided for today, whatever the outcome
    if (!checkinToday(s.chat_id, day)) continue;
    try {
      const recent = await env.DB.prepare("SELECT who, text FROM chat_log WHERE chat_id = ? AND bot = ? ORDER BY id DESC LIMIT 30").bind(s.chat_id, s.bot).all();
      const notes = (await listNotes(env)).slice(0, 15).map((n) => `- ${n.text}`).join("\n");
      const msg = await complete(env, CHECKIN_PROMPT, checkinUser(formatLog(recent.results), notes), { max_tokens: 200, temperature: 0.8, tier: "simple" });
      if (msg) await sendText(benv, s.chat_id, msg);
    } catch (e) {
      await logEvent(env, "family.checkin.error", String(e && e.message));
    }
  }
}
