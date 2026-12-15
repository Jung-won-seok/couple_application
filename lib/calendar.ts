export type Day = string;
const dayMs = 86400000;
export function koreaDay(now = new Date()): Day {
  return new Date(now.getTime() + 9 * 3600000).toISOString().slice(0, 10);
}
export function plusDays(day: Day, days: number): Day {
  return new Date(Date.parse(day + "T00:00:00Z") + days * dayMs)
    .toISOString()
    .slice(0, 10);
}
export function distance(from: Day, to: Day) {
  return Math.round((Date.parse(to) - Date.parse(from)) / dayMs);
}
export function countdown(day: Day, today = koreaDay()) {
  const d = distance(today, day);
  return d === 0 ? "D-day" : d > 0 ? "D-" + d : "D+" + Math.abs(d);
}
export function pretty(day: Day, year = false, lang: "ko" | "ru" = "ko") {
  return new Intl.DateTimeFormat(lang === "ru" ? "ru-RU" : "ko-KR", {
    timeZone: "UTC",
    ...(year ? { year: "numeric" as const } : {}),
    month: "long",
    day: "numeric",
    weekday: "short",
  }).format(new Date(day + "T00:00:00Z"));
}
export function monthStart(day: Day, offset = 0) {
  const date = new Date(day + "T00:00:00Z");
  date.setUTCDate(1);
  date.setUTCMonth(date.getUTCMonth() + offset);
  return date.toISOString().slice(0, 10);
}
export function monthDays(day: Day) {
  const start = monthStart(day);
  const first = plusDays(start, -new Date(start + "T00:00:00Z").getUTCDay());
  const count = Math.ceil(distance(first, monthStart(start, 1)) / 7) * 7;
  return Array.from({ length: count }, (_, i) => plusDays(first, i));
}
export function yearly(date: Day, year: number) {
  // Leap-day anniversaries fall on the last day of February in common years.
  const prefix = String(year) + date.slice(4, 7);
  const last = plusDays(monthStart(prefix + "-01", 1), -1);
  return (
    prefix +
    "-" +
    String(Math.min(Number(date.slice(8)), Number(last.slice(8)))).padStart(
      2,
      "0",
    )
  );
}
export function milestones(start: Day, from: Day, to: Day) {
  const result: { day: Day; title: string }[] = [];
  const lo = Math.max(1, Math.ceil((distance(start, from) + 1) / 100));
  for (let n = lo; n * 100 <= distance(start, to) + 1; n++)
    result.push({ day: plusDays(start, n * 100 - 1), title: n * 100 + "일" });
  for (
    let y = Math.max(Number(from.slice(0, 4)), Number(start.slice(0, 4)) + 1);
    y <= Number(to.slice(0, 4));
    y++
  ) {
    const day = yearly(start, y);
    if (day >= from && day <= to)
      result.push({ day, title: y - Number(start.slice(0, 4)) + "주년" });
  }
  return result.sort((a, b) => a.day.localeCompare(b.day));
}
