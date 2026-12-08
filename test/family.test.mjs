// Run with: node --test test/family.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { checkinMinute, checkinDue, checkinToday, formatLog, parseFacts, factNote, extractUser, parseCheckinToggle } from "../src/family.js";

test("check-in time falls between 19:00 and 21:00 and is stable per chat and day", () => {
  const m = checkinMinute("chat-1", "2026-12-08");
  assert.ok(m >= 19 * 60 && m < 21 * 60);
  assert.equal(checkinMinute("chat-1", "2026-12-08"), m);
  assert.equal(checkinDue(m, m), true);
  assert.equal(checkinDue(m + 4, m), false);
  assert.equal(checkinDue(m - 1, m), false);
});

test("check-in happens on about one day in three", () => {
  let n = 0;
  for (let d = 1; d <= 300; d++) if (checkinToday("chat-1", `2026-01-${d}`)) n++;
  assert.ok(n > 60 && n < 140, `got ${n}`);
});

test("log lines are oldest first, skip empty text, respect the budget", () => {
  const rows = [
    { who: "Chị Hảo", text: "mai nộp hồ sơ ATTP" },
    { who: "Bin", text: "   " },
    { who: "Nhân", text: "ok" },
  ];
  assert.equal(formatLog(rows), "- Nhân: ok\n- Chị Hảo: mai nộp hồ sơ ATTP");
  assert.equal(formatLog(rows, 10).split("\n").length, 1);
});

test("facts parse from JSON, are capped at five and keep the speaker", () => {
  const raw = 'Đây là kết quả: [{"who":"Chị Hảo","fact":"Nộp hồ sơ ATTP trước 15/12"},{"who":"","fact":""}]';
  const facts = parseFacts(raw);
  assert.deepEqual(facts, [{ who: "Chị Hảo", fact: "Nộp hồ sơ ATTP trước 15/12" }]);
  assert.equal(factNote(facts[0]), "Chị Hảo: Nộp hồ sơ ATTP trước 15/12");
  assert.deepEqual(parseFacts("[]"), []);
  assert.deepEqual(parseFacts("không phải json"), []);
  const six = JSON.stringify(Array.from({ length: 6 }, (_, i) => ({ who: "A", fact: `f${i}` })));
  assert.equal(parseFacts(six).length, 5);
});

test("extraction prompt lists what is already remembered", () => {
  const u = extractUser("- Nhân: ok", [{ text: "Sinh nhật bé: 3/5" }]);
  assert.match(u, /Sinh nhật bé: 3\/5/);
  assert.match(u, /Nhân: ok/);
});

test("check-in toggle words", () => {
  assert.equal(parseCheckinToggle("bat hoi tham"), "on");
  assert.equal(parseCheckinToggle("tat che do hoi tham"), "off");
  assert.equal(parseCheckinToggle("hoi tham nha"), null);
});
