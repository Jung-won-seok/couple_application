import { milestones, yearly } from "./calendar.ts";
import { celebrations } from "./welcome.ts";
import type { Plan, Kind, Member } from "./model";
export type Occurrence = {
  id: string;
  title: string;
  day: string;
  end: string;
  kind: Kind;
  plan?: Plan;
};
export function agenda(
  plans: Plan[],
  start: string,
  from: string,
  to: string,
  members?: Member[],
): Occurrence[] {
  const dates = members ? celebrations(start, members, from, to) : milestones(start, from, to);
  const result: Occurrence[] = dates.map((m) => ({
    id: "auto-" + m.day + m.title,
    title: m.title,
    day: m.day,
    end: m.day,
    kind: "anniversary",
  }));
  for (const plan of plans) {
    if (!plan.start_day || !plan.end_day) continue;
    if (plan.annual) {
      for (
        let y = Math.max(
          Number(from.slice(0, 4)),
          Number(plan.start_day.slice(0, 4)),
        );
        y <= Number(to.slice(0, 4));
        y++
      ) {
        const day = yearly(plan.start_day, y);
        if (day >= from && day <= to)
          result.push({
            id: plan.id,
            title: plan.title,
            day,
            end: day,
            kind: plan.kind,
            plan,
          });
      }
    } else if (plan.start_day <= to && plan.end_day >= from)
      result.push({
        id: plan.id,
        title: plan.title,
        day: plan.start_day,
        end: plan.end_day,
        kind: plan.kind,
        plan,
      });
  }
  return result.sort(
    (a, b) =>
      a.day.localeCompare(b.day) || a.title.localeCompare(b.title, "ko"),
  );
}
