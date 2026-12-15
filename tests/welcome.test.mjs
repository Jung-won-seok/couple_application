import test from "node:test";
import assert from "node:assert/strict";
import { plusDays } from "../lib/calendar.ts";
import { agenda } from "../lib/agenda.ts";
import {
  celebrations, celebrationHeading, chooseWelcome, cooldown, koreaClock,
} from "../lib/welcome.ts";

const start = "2026-11-22";

test("한국 시간으로 계절과 시간대가 바뀌는 정확한 시점 20가지", () => {
  const periods = ["dawn", "morning", "day", "sunset", "night"];
  const hours = ["00", "06", "11", "17", "20"];
  for (const [month, season, prior] of [
    ["03", "spring", "winter"], ["06", "summer", "spring"],
    ["09", "autumn", "summer"], ["12", "winter", "autumn"],
  ]) {
    const day = "2027-" + month + "-01";
    for (const [i, hour] of hours.entries()) {
      const now = new Date(day + "T" + hour + ":00:00+09:00");
      assert.deepEqual(koreaClock(now), { today: day, season, period: periods[i] });
      assert.deepEqual(koreaClock(new Date(+now - 1)), {
        today: i === 0 ? plusDays(day, -1) : day,
        season: i === 0 ? prior : season,
        period: periods.at(i - 1),
      });
    }
  }
});

test("첫날을 포함한 100일 단위와 매년 주년을 홈과 달력에 한 번씩 표시", () => {
  assert.deepEqual(celebrations(start, [], start), []);
  const hundredth = celebrations(start, [], "2027-03-01");
  assert.equal(hundredth[0].title, "100일");
  assert.equal(celebrationHeading(hundredth), "우리 100일 축하해!");
  assert.deepEqual(celebrations(start, [], "2027-03-02"), []);
  for (const count of [100, 200, 300, 400, 500, 1000, 2200]) {
    const day = plusDays(start, count - 1);
    const title = count + "일";
    assert.equal(celebrations(start, [], day).filter(e => e.title === title).length, 1);
    assert.equal(agenda([], start, day, day, []).filter(e => e.title === title).length, 1);
  }
  assert.equal(celebrations(start, [], "2027-11-22")[0].title, "1주년");
  assert.equal(celebrations(start, [], "2030-11-22")[0].title, "4주년");
  assert.deepEqual(celebrations(start, [], "2027-11-23"), []);
});

test("공휴일과 생일이 겹쳐도 모든 이름을 보존하고 한 장면으로 축하", () => {
  const people = [{ slot: 1, birthday: "2000-12-25" }, { slot: 2, birthday: "2004-12-25" }];
  const events = celebrations(start, people, "2026-12-25");
  assert.deepEqual(events.map(e => e.kind), ["christmas", "wonBirthday", "yanaBirthday"]);
  assert.match(celebrationHeading(events), /특별/);
  assert.deepEqual(
    celebrations(start, [], "2026-12-31", "2027-03-14").map(e => e.kind),
    ["newYear", "valentine", "milestone", "whiteDay"],
  );
});

test("2월 29일 생일은 평년에는 2월 마지막 날에 축하", () => {
  const leap = [{ slot: 2, birthday: "2004-02-29" }];
  assert.equal(celebrations(start, leap, "2027-02-28")[0].kind, "yanaBirthday");
  assert.equal(celebrations(start, leap, "2028-02-29")[0].kind, "yanaBirthday");
  assert.deepEqual(celebrations(start, leap, "2028-02-28"), []);
});

test("기념일과 만남이 우선이며 탭 이동과 빠른 재접속에는 환영 인사를 반복하지 않음", () => {
  assert.equal(chooseWelcome(true, true, true, cooldown, cooldown), "celebrate");
  assert.equal(chooseWelcome(false, true, false, 0, cooldown), "meet");
  assert.equal(chooseWelcome(false, true, true, cooldown, cooldown - 1), null);
  assert.equal(chooseWelcome(false, false, true, cooldown - 1, cooldown), null);
  assert.equal(chooseWelcome(false, false, true, cooldown, 0), null);
  assert.equal(chooseWelcome(false, false, false, cooldown, cooldown), null);
  assert.equal(chooseWelcome(false, false, true, cooldown, cooldown), "arrive");
});
