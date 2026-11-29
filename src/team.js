// Bridge to AI Team (the owner's PC). The Worker keeps a small queue in D1; AI Team pulls it,
// does the work with Claude/ChatGPT on the PC, and posts the answer back. AI Team can also
// message the owner here (e.g. "job done"). All /team/* calls need the header X-Team-Key = TEAM_KEY.
import { sendText } from "./zalo.js";
import { botById, botEnv } from "./bots.js";
import { storeFile } from "./tools.js";

const OFFLINE_MS = 3 * 60 * 1000; // no poll for this long = PC is off or asleep
const LOST_MS = 45 * 60 * 1000; // taken but no answer for this long = give up and tell the person

let ready = false;
async function ensure(env) {
  if (ready) return;
  await env.DB.batch([
    env.DB.prepare(
      "CREATE TABLE IF NOT EXISTS team_queue (id INTEGER PRIMARY KEY AUTOINCREMENT, bot TEXT NOT NULL, chat_id TEXT NOT NULL, who TEXT, text TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'new', created_at INTEGER NOT NULL, taken_at INTEGER)"
    ),
    env.DB.prepare("CREATE TABLE IF NOT EXISTS team_meta (k TEXT PRIMARY KEY, v TEXT NOT NULL)"),
  ]);
  ready = true;
}
async function getMeta(env, k) {
  const r = await env.DB.prepare("SELECT v FROM team_meta WHERE k = ?").bind(k).first();
  return r ? r.v : null;
}
async function setMeta(env, k, v) {
  await env.DB.prepare("INSERT INTO team_meta (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v").bind(k, String(v)).run();
}

export const teamEnabled = (env) => !!env.TEAM_KEY;

// From a chat: put a task in the queue and tell the person what happens next
export async function enqueueTeam(env, { chatId, who, text }) {
  await ensure(env);
  const now = Date.now();
  const r = await env.DB.prepare("INSERT INTO team_queue (bot, chat_id, who, text, created_at) VALUES (?, ?, ?, ?, ?)")
    .bind(env.BOT_ID || "main", String(chatId), who || "", text, now)
    .run();
  // Remember where AI Team should send its own messages (the latest person who gave it work)
  await setMeta(env, "notify", JSON.stringify({ bot: env.BOT_ID || "main", chat: String(chatId) }));
  const last = Number(await getMeta(env, "last_poll")) || 0;
  const online = now - last < OFFLINE_MS;
  await sendText(
    env,
    chatId,
    online
      ? `Đã giao cho AI Team trên máy tính (việc #${r.meta.last_row_id}). Làm xong em nhắn lại ngay ở đây nhé.`
      : `Đã ghi việc #${r.meta.last_row_id} cho AI Team. Máy tính đang tắt hoặc ngủ, nên việc sẽ được làm khi máy bật lại; xong em nhắn ở đây.`
  );
}

// Cron: tell the person when a taken job never came back (PC restarted mid-job)
export async function runTeamWatch(env) {
  if (!teamEnabled(env)) return;
  await ensure(env);
  const { results } = await env.DB.prepare("SELECT id, bot, chat_id, text FROM team_queue WHERE status = 'taken' AND taken_at < ? LIMIT 20")
    .bind(Date.now() - LOST_MS)
    .all();
  for (const r of results) {
    await env.DB.prepare("UPDATE team_queue SET status = 'lost' WHERE id = ?").bind(r.id).run();
    const benv = botEnv(env, botById(r.bot));
    if (benv.BOT_TOKEN) await sendText(benv, r.chat_id, `AI Team chưa làm xong việc #${r.id} ("${r.text.slice(0, 60)}"). Anh/chị gửi lại "@team ..." giúp em nhé.`);
  }
}

function authorized(env, request) {
  return teamEnabled(env) && request.headers.get("X-Team-Key") === env.TEAM_KEY;
}

// /team/queue (GET), /team/result (POST), /team/notify (POST). Returns null when the path is not ours.
export async function handleTeam(request, env, url) {
  if (!url.pathname.startsWith("/team/")) return null;
  if (!authorized(env, request)) return new Response("forbidden", { status: 403 });
  await ensure(env);

  if (request.method === "GET" && url.pathname === "/team/queue") {
    const now = Date.now();
    await setMeta(env, "last_poll", now);
    const { results } = await env.DB.prepare("SELECT id, bot, chat_id, who, text, created_at FROM team_queue WHERE status = 'new' ORDER BY id LIMIT 5").all();
    for (const r of results) await env.DB.prepare("UPDATE team_queue SET status = 'taken', taken_at = ? WHERE id = ?").bind(now, r.id).run();
    return Response.json({ items: results });
  }

  let body;
  try {
    body = await request.json();
  } catch {
    return new Response("bad json", { status: 400 });
  }

  // Answer for a queued task: text (+ files as base64) goes back to the chat that asked
  if (request.method === "POST" && url.pathname === "/team/result") {
    const row = await env.DB.prepare("SELECT id, bot, chat_id FROM team_queue WHERE id = ?").bind(Number(body.id)).first();
    if (!row) return new Response("not found", { status: 404 });
    const benv = botEnv(env, botById(row.bot));
    const links = await storeAll(env, url.origin, body.files);
    await sendText(benv, row.chat_id, [String(body.text || "AI Team đã làm xong.").trim(), ...links].join("\n\n"));
    await env.DB.prepare("UPDATE team_queue SET status = 'done' WHERE id = ?").bind(row.id).run();
    return Response.json({ ok: true, files: links.length });
  }

  // A message from AI Team to the owner (job finished on the web app, questions, alerts)
  if (request.method === "POST" && url.pathname === "/team/notify") {
    const target = JSON.parse((await getMeta(env, "notify")) || "null") || (env.TEAM_NOTIFY_CHAT ? { bot: "main", chat: env.TEAM_NOTIFY_CHAT } : null);
    if (!target) return Response.json({ ok: false, error: "Chưa biết gửi cho ai: nhắn \"@team chào\" cho bot một lần." }, { status: 409 });
    const benv = botEnv(env, botById(target.bot));
    const links = await storeAll(env, url.origin, body.files);
    await sendText(benv, target.chat, [String(body.text || "").trim(), ...links].filter(Boolean).join("\n\n"));
    return Response.json({ ok: true });
  }

  return new Response("not found", { status: 404 });
}

async function storeAll(env, origin, files) {
  const links = [];
  for (const f of (Array.isArray(files) ? files : []).slice(0, 5)) {
    try {
      const bin = Uint8Array.from(atob(String(f.b64 || "")), (c) => c.charCodeAt(0));
      if (!bin.length || bin.length > 10 * 1024 * 1024) continue;
      const name = String(f.name || "file").replace(/[\\/"<>|?*\x00-\x1f]/g, "_").slice(0, 120);
      const url = await storeFile(env, origin, { body: bin, type: f.type || "application/octet-stream", filename: name });
      links.push(`📎 ${name}: ${url}`);
    } catch {}
  }
  return links;
}
