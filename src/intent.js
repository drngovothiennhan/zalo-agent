// Small, pure checks on the wording of a message. No imports, testable with node.

const norm = (s) => String(s || "").toLowerCase().normalize("NFC");

// Polite lead-ins people put before a command: "hãy ghi nhớ …", "làm ơn nhắc tôi …"
const LEAD_IN = /^(hãy|hay|làm ơn|lam on|xin|giúp tôi|giúp mình)\s+/i;

// Removes a polite lead-in so the command word is first ("hãy ghi nhớ: X" -> "ghi nhớ: X")
export function stripLeadIn(text) {
  return String(text || "").trim().replace(LEAD_IN, "");
}

// The person points at a picture or file that is not in this message ("lịch thi trong hình này")
const POINTS_TO_MEDIA = /(hình|ảnh|hinh|anh|tranh|file|tài liệu|tài liệu|tệp)\s*(này|nè|đó|trên|vừa|kia|ở trên)|trong hình|trong ảnh|trong file/;

export function pointsToMissingMedia(text) {
  return POINTS_TO_MEDIA.test(norm(text));
}

// Zalo errors and rejections that mean "this provider cannot be used from here" (not a bad question)
export const LOCATION_BLOCKED = /location is not supported|FAILED_PRECONDITION/i;

// A reminder said in everyday words, anywhere in the sentence:
// "mai 7h họp, nhớ nhắc anh", "thứ 6 khám răng cho bé, đừng để em quên", "15 phút nữa gọi anh dậy".
// Needs both a "remind me" cue and a time cue; the AI then decides for sure (it may still say "not a reminder").
const REMIND_CUE = /nhắc|nhớ (?:giùm|giúp|hộ|báo|gọi)|đừng (?:để|cho) (?:tôi|anh|em|mình|con|chị)?\s*quên|kẻo quên|báo (?:tôi|anh|em|mình|con|chị|giùm|giúp|hộ|thức)|gọi (?:tôi|anh|em|mình|con|chị) dậy|hẹn giờ|đặt lịch|lên lịch|ghi lịch|báo thức/;
const TIME_CUE = /\d{1,2}\s*(?:h|giờ|g\b|:\d{2})|\b(?:sáng|trưa|chiều|tối|đêm|khuya)\b|\b(?:mai|mốt|hôm nay|tối nay|sáng nay|chiều nay)\b|tuần (?:sau|tới)|tháng (?:sau|tới)|thứ\s*(?:[2-7]|hai|ba|tư|năm|sáu|bảy)|chủ nhật|ngày\s*\d|\d+\s*(?:phút|tiếng)\s*(?:nữa|sau)|lát nữa|tí nữa|chút nữa|mỗi (?:ngày|sáng|trưa|chiều|tối|tuần)|hằng ngày|hàng ngày/;

export function looksLikeReminder(text) {
  const t = norm(text);
  if (/^nhắc lại\b/.test(t)) return false; // "nhắc lại" = "say that again"
  if (/^(nhắc|\/remind)/.test(t)) return true;
  if (/^(?:đặt |cài |hẹn )?(báo thức|chuông báo|hẹn giờ|đánh thức)|^gọi (tôi|mình|em|anh|chị|con) dậy/.test(t)) return true;
  return REMIND_CUE.test(t) && TIME_CUE.test(t);
}

// "@team …", "ai team: …", "nhờ AI Team …", "giao việc cho đội AI …" -> the task text for AI Team on the PC
const TEAM_CMD = /^(?:@\s*team|@?\s*ai\s*team|nhờ\s+(?:ai\s*team|đội\s*ai|đội)|giao(?:\s+việc)?(?:\s+cho)?\s+(?:ai\s*team|đội\s*ai|đội))(?=[\s:,.\-]|$)[\s:,.\-]*/i;

export function teamRequest(text) {
  const t = String(text || "").trim().normalize("NFC");
  const m = TEAM_CMD.exec(t);
  if (!m) return null;
  return t.slice(m[0].length).trim();
}
