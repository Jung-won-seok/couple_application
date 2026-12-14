import { koreaDay, milestones, yearly } from "./calendar.ts";
import type { Member } from "./model";

export const seasons = { spring: "봄", summer: "여름", autumn: "가을", winter: "겨울" };
export const periods = { dawn: "새벽", morning: "아침", day: "낮", sunset: "저녁", night: "밤" };
export type Season = keyof typeof seasons;
export type Period = keyof typeof periods;
export type Person = "won" | "yana";
export type Welcome = "arrive" | "meet" | "celebrate";

export const greetings: Record<Period, string> = {
  dawn: "좋은 꿈 꿔, 내일 또 만나.",
  morning: "잘 잤어? 오늘도 좋은 하루 보내!",
  day: "오늘 하루는 잘 보내고 있어?",
  sunset: "오늘도 정말 고생했어.",
  night: "오늘 하루도 함께해서 좋았어.",
};
export const eventNames = {
  christmas: "크리스마스",
  wonBirthday: "원석 생일",
  yanaBirthday: "야나 생일",
  anniversary: "주년",
  milestone: "100일 단위",
  newYear: "새해",
  valentine: "밸런타인데이",
  whiteDay: "화이트데이",
};
export type EventKind = keyof typeof eventNames;
export type Celebration = { kind: EventKind; title: string; day: string };

export function koreaClock(now = new Date()) {
  const today = koreaDay(now);
  const hour = (now.getUTCHours() + 9) % 24;
  const month = Number(today.slice(5, 7));
  const season: Season = month < 3 || month === 12 ? "winter"
    : month < 6 ? "spring" : month < 9 ? "summer" : "autumn";
  const period: Period = hour < 6 ? "dawn" : hour < 11 ? "morning"
    : hour < 17 ? "day" : hour < 20 ? "sunset" : "night";
  return { today, season, period };
}

export function celebrations(
  start: string,
  members: Pick<Member, "slot" | "birthday">[],
  from: string,
  to = from,
): Celebration[] {
  const result: Celebration[] = milestones(start, from, to).map(({ day, title }) => ({
    day, title, kind: title.endsWith("주년") ? "anniversary" : "milestone",
  }));
  const add = (kind: EventKind, day: string) => {
    if (day >= from && day <= to) result.push({ day, kind, title: eventNames[kind] });
  };
  for (let year = Number(from.slice(0, 4)); year <= Number(to.slice(0, 4)); year++) {
    add("christmas", year + "-12-25");
    add("newYear", year + "-01-01");
    add("valentine", year + "-02-14");
    add("whiteDay", year + "-03-14");
    for (const member of members) {
      if (member.birthday) {
        const day = yearly(member.birthday, year);
        if (day >= member.birthday) add(member.slot === 1 ? "wonBirthday" : "yanaBirthday", day);
      }
    }
  }
  const priority = Object.keys(eventNames);
  return result.sort((a, b) => a.day.localeCompare(b.day)
    || priority.indexOf(a.kind) - priority.indexOf(b.kind));
}

export function celebrationHeading(events: Celebration[]) {
  const first = events[0];
  if (!first) return "";
  if (events.length > 2) return "오늘은 더 특별한 날!";
  if (events.length === 2) return "오늘은 두 배로 특별해!";
  switch (first.kind) {
    case "wonBirthday": return "원석아, 생일 축하해!";
    case "yanaBirthday": return "야나야, 생일 축하해!";
    case "christmas": return "메리 크리스마스!";
    case "newYear": return "새해에도 우리 함께!";
    case "valentine": return "달콤한 밸런타인데이";
    case "whiteDay": return "우리의 화이트데이";
    default: return "우리 " + first.title + " 축하해!";
  }
}

export const durations: Record<Welcome, number> = { arrive: 1700, meet: 2650, celebrate: 2850 };
export const cooldown = 5 * 60 * 1000;

export function chooseWelcome(
  special: boolean, together: boolean, returning: boolean, sinceSolo: number, sinceMeeting: number,
): Welcome | null {
  if (special) return "celebrate";
  if (together && sinceMeeting >= cooldown) return "meet";
  if (!together && returning && sinceSolo >= cooldown && sinceMeeting >= cooldown) return "arrive";
  return null;
}
