import test from "node:test";
import assert from "node:assert/strict";
import {
  koreaDay,
  plusDays,
  countdown,
  distance,
  milestones,
  monthDays,
  yearly,
} from "../lib/calendar.ts";
import { agenda } from "../lib/agenda.ts";
import { webUrl } from "../lib/model.ts";

test("한국 자정과 사귄 첫날", () => {
  assert.equal(koreaDay(new Date("2026-12-13T14:59:59Z")), "2026-12-13");
  assert.equal(koreaDay(new Date("2026-12-13T15:00:00Z")), "2026-12-14");
  const start = "2026-11-22";
  assert.equal(distance(start, koreaDay(new Date("2026-11-21T15:00:00Z"))) + 1, 1);
  assert.equal(distance(start, "2026-11-23") + 1, 2);
  assert.equal(distance(start, "2026-12-13") + 1, 22);
  assert.equal(distance(start, "2026-12-15") + 1, 24);
  assert.equal(countdown("2026-12-13", "2026-12-13"), "D-day");
  assert.equal(countdown("2026-12-15", "2026-12-13"), "D-2");
});
test("100일과 200일은 첫날을 포함하고 주년은 같은 월일", () => {
  const start = "2026-11-22",
    list = milestones(start, start, "2027-11-22");
  assert.deepEqual(
    list.map((x) => x.title),
    ["100일", "200일", "300일", "1주년"],
  );
  assert.equal(list[0].day, plusDays(start, 99));
  assert.equal(list[1].day, plusDays(start, 199));
  assert.deepEqual(list.map((x) => x.day), [
    "2027-03-01", "2027-06-09", "2027-09-17", "2027-11-22",
  ]);
  assert.equal(countdown(list[0].day, "2026-12-15"), "D-76");
  assert.equal(countdown(list[0].day, "2027-03-01"), "D-day");
  assert.equal(yearly("2024-02-29", 2025), "2025-02-28");
  assert.equal(yearly("2024-02-29", 2028), "2028-02-29");
});
test("월간 달력은 일요일부터 토요일까지 빠짐없이 포함", () => {
  for (let y = 2024; y < 2032; y++)
    for (let m = 1; m <= 12; m++) {
      const first = y + "-" + String(m).padStart(2, "0") + "-01";
      const days = monthDays(first);
      assert.ok(days.includes(first));
      assert.equal(days.length % 7, 0);
      assert.equal(new Date(days[0]).getUTCDay(), 0);
      assert.equal(new Date(days.at(-1)).getUTCDay(), 6);
      assert.equal(new Set(days).size, days.length);
    }
});
test("버킷을 일정으로 전환하면 동일 ID가 달력에 나타나고 월 경계 여행을 유지", () => {
  const p = {
    id: "skate",
    kind: "date",
    title: "대구 스케이트장",
    start_day: null,
    end_day: null,
  };
  const args = ["2026-11-22", "2027-01-01", "2027-01-31"];
  assert.equal(agenda([p], ...args).filter((x) => x.plan).length, 0);
  const scheduled = { ...p, start_day: "2026-12-31", end_day: "2027-01-02" };
  const [entry] = agenda([scheduled], ...args);
  assert.equal(entry.id, p.id);
  assert.equal(entry.end, "2027-01-02");
});
test("직접 등록한 반복 기념일과 지난 일회성 일정", () => {
  const annual = {
    id: "birth",
    kind: "anniversary",
    title: "생일",
    start_day: "2024-02-29",
    end_day: "2024-02-29",
    annual: true,
  };
  const result = agenda(
    [annual, { ...annual, id: "once", annual: false }],
    "2026-01-01",
    "2027-02-01",
    "2027-02-28",
  );
  assert.ok(result.some((x) => x.id === "birth" && x.day === "2027-02-28"));
  assert.ok(!result.some((x) => x.id === "once"));
});
test("지도와 음악 링크 허용 형식", () => {
  assert.equal(webUrl("javascript:alert(1)"), null);
  assert.equal(webUrl(""), null);
  assert.equal(webUrl("https://example.com/p"), "https://example.com/p");
});
