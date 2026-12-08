// Family awareness: what the group said, what to remember, when to ask after everyone. Pure: no imports, testable with node.

// Small deterministic hash so each chat gets its own check-in time each day
export function hashStr(s) {
  let h = 5381;
  for (const ch of String(s)) h = ((h * 33) ^ ch.charCodeAt(0)) >>> 0;
  return h;
}

export const CHECKIN_FROM = 19 * 60; // 19:00
export const CHECKIN_SPAN = 120; // until 21:00
const CHECKIN_WINDOW = 4; // cron runs every minute; a check-in is caught within this many minutes

// The minute (since midnight, VN time) at which this chat's check-in falls on this day
export function checkinMinute(chatId, day) {
  return CHECKIN_FROM + (hashStr(`${chatId}|${day}`) % CHECKIN_SPAN);
}

// Is it check-in time now?
export function checkinDue(minutes, target) {
  return minutes >= target && minutes < target + CHECKIN_WINDOW;
}

// Ask after the family about 1 day in 3, so it feels occasional rather than daily
export function checkinToday(chatId, day) {
  return hashStr(`ask|${chatId}|${day}`) % 3 === 0;
}

// Lines of the group log as the model reads them
export function formatLog(rows, maxChars = 6000) {
  const lines = [];
  let used = 0;
  // rows arrive newest first; keep the most recent ones that fit
  for (const r of rows) {
    const text = String(r.text || "").replace(/\s+/g, " ").trim().slice(0, 240);
    if (!text) continue;
    const line = `- ${r.who || "Ai đó"}: ${text}`;
    if (used + line.length > maxChars) break;
    used += line.length;
    lines.unshift(line);
  }
  return lines.join("\n");
}

// Facts the model returns as JSON: [{"who": "...", "fact": "..."}]
export function parseFacts(raw) {
  const m = String(raw || "").match(/\[[\s\S]*\]/);
  if (!m) return [];
  let arr;
  try {
    arr = JSON.parse(m[0]);
  } catch {
    return [];
  }
  if (!Array.isArray(arr)) return [];
  const out = [];
  for (const f of arr) {
    const who = String(f?.who || "").trim().slice(0, 40);
    const fact = String(f?.fact || "").trim().replace(/\s+/g, " ").slice(0, 200);
    if (!fact) continue;
    out.push({ who, fact });
    if (out.length >= 5) break;
  }
  return out;
}

// The note text stored for a fact: who said it, then what
export function factNote(f) {
  return f.who ? `${f.who}: ${f.fact}` : f.fact;
}

export const EXTRACT_PROMPT = `Bạn đọc đoạn chat của một nhóm Zalo gia đình và chọn ra những điều ĐÁNG GHI NHỚ lâu dài: lời hứa, việc sẽ làm và hạn chót, lịch hẹn, sự kiện, sở thích hoặc dị ứng của ai đó, việc gia đình cần lưu ý, lời dặn quan trọng của người lớn.
Bỏ qua: chào hỏi, đùa vui, tán gẫu nhất thời, nội dung đã có trong "Đã ghi trước đó".
Trả về DUY NHẤT một mảng JSON, tối đa 5 mục, dạng [{"who": "tên người nói hoặc người liên quan", "fact": "một câu ngắn, đủ nghĩa, viết lại bằng lời của bạn"}]. Nếu không có gì đáng ghi nhớ, trả về [].
Giữ nguyên tên riêng đúng chính tả trong đoạn chat.`;

export function extractUser(lines, existingNotes) {
  const prev = (existingNotes || []).slice(0, 30).map((n) => `- ${n.text}`).join("\n") || "(chưa có)";
  return `Đã ghi trước đó:\n${prev}\n\nĐoạn chat mới:\n${lines}`;
}

export const CHECKIN_PROMPT = `Bạn là trợ lý thân thiết của một gia đình trên Zalo. Hãy viết MỘT tin nhắn ngắn (1–2 câu) để hỏi thăm cả nhà, giọng ấm áp, tự nhiên như người thân nhắn.
Nếu trong "Chuyện gần đây" hoặc "Điều đã ghi nhớ" có việc đang dở, lời hứa hay sự kiện sắp tới, hãy hỏi thăm đúng việc đó (ví dụ "chị Hảo ơi, việc ATTP tuần này xong chưa ạ?"). Nếu không có gì cụ thể, hỏi thăm sức khỏe, bữa cơm hay chuyện trong ngày.
Không liệt kê, không mở đầu bằng "Chào cả nhà" mỗi lần, không dùng quá nhiều emoji, không nhắc lại nguyên văn các ghi chú.`;

export function checkinUser(recentLines, notesLines) {
  return `Chuyện gần đây trong nhóm:\n${recentLines || "(chưa có)"}\n\nĐiều đã ghi nhớ:\n${notesLines || "(chưa có)"}`;
}

// "bật hỏi thăm" / "tắt hỏi thăm" (accents already removed by norm)
export function parseCheckinToggle(normText) {
  if (/^(bat|mo) (che do )?hoi tham/.test(normText)) return "on";
  if (/^(tat|dung) (che do )?hoi tham/.test(normText)) return "off";
  return null;
}
