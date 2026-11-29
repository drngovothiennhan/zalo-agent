import { test } from "node:test";
import assert from "node:assert/strict";
import { looksLikeReminder, teamRequest } from "../src/intent.js";

test("reminders said in everyday words", () => {
  for (const s of [
    "nhắc tôi 7h sáng mai lấy mẫu thức ăn",
    "Mai 7h họp giao ban, nhớ nhắc anh nhé",
    "thứ 6 khám răng cho bé, đừng để em quên",
    "15 phút nữa gọi anh dậy",
    "tối nay 8 giờ báo anh gọi cho mẹ",
    "đặt báo thức 5h30",
    "mỗi sáng nhắc cả nhà uống nước",
  ]) assert.equal(looksLikeReminder(s), true, s);
});

test("not reminders", () => {
  for (const s of ["nhắc lại câu vừa rồi", "nhớ con quá", "hôm nay ăn gì", "sáng nay trời đẹp ghê", "kể chuyện cười đi"]) {
    assert.equal(looksLikeReminder(s), false, s);
  }
});

test("team requests", () => {
  assert.equal(teamRequest("@team soạn giáo án bài cảm mạo"), "soạn giáo án bài cảm mạo");
  assert.equal(teamRequest("AI Team: làm file Excel thu chi"), "làm file Excel thu chi");
  assert.equal(teamRequest("nhờ đội AI tra cứu thuốc mới"), "tra cứu thuốc mới");
  assert.equal(teamRequest("giao việc cho AI team, viết báo cáo"), "viết báo cáo");
  assert.equal(teamRequest("@team"), "");
  assert.equal(teamRequest("team building cuối tuần"), null);
  assert.equal(teamRequest("đội bóng hôm nay thắng"), null);
});
