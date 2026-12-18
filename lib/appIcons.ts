// Only built-in illustrations can be referenced by an installation URL.
export const themes = [
  ["default", "사잇날", "Саиналь"],
  ["puppy", "하늘 강아지", "Щенок"],
  ["bunny", "보라 토끼", "Зайка"],
  ["duo", "둘이서", "Вдвоём"],
  ["hug", "꼭 안아줘", "Объятия"],
  ["pink", "분홍 하트", "Сердце"],
  ["dusk", "노을빛", "Закат"],
  ["date", "기념일", "Календарь"],
  ["film", "필름 카메라", "Камера"],
  ["logo", "사잇날 로고", "Логотип"],
  ["night", "별이 뜬 밤", "Ночь"],
  ["pastel", "솜사탕", "Пастель"],
] as const;
export type Theme = (typeof themes)[number][0];
export const assets = "/icon-themes/v1";
export function themePath(id: Theme) {
  if (!themes.some(([key]) => key === id)) throw Error("Unknown theme");
  return assets + "/" + id;
}
export function installPath(id: Theme, lang: "ko" | "ru") {
  return themePath(id) + "/" + (lang === "ru" ? "ru" : "ko") + ".html";
}
export const sizes = [180, 192, 512, "maskable", 1024] as const;
export type Size = (typeof sizes)[number];
export const clamp = (value: number, min: number, max: number) =>
  Math.max(min, Math.min(max, value));
export type Point = { x: number; y: number };
export const initial = {
  x: 0,
  y: 0,
  zoom: 1,
  turn: 0,
  bg: "#fff6f3",
  border: "#ffffff",
  width: 0,
  sticker: "none" as "none" | "heart" | "puppy" | "bunny",
};
export type Edit = typeof initial;

// Normalized coordinates use the middle of the square as the origin.
// Zoom 1 fills the crop. Zooming out can show an entire photo booth strip.
export function geometry(edit: Edit, w: number, h: number) {
  const [a, b] = edit.turn % 2 ? [h, w] : [w, h];
  const zoom = clamp(edit.zoom, Math.min(w, h) / Math.max(w, h), 6);
  const scale = zoom / Math.min(w, h);
  const bound = (n: number, side: number) => {
    const limit = Math.abs(1 - side * scale) / 2;
    return clamp(n, -limit, limit);
  };
  return { scale, x: bound(edit.x, a), y: bound(edit.y, b), zoom };
}
export function transform(
  edit: Edit,
  w: number,
  h: number,
  from: Point,
  to: Point,
  ratio: number,
) {
  const start = geometry(edit, w, h);
  const zoom = clamp(start.zoom * ratio, Math.min(w, h) / Math.max(w, h), 6);
  const factor = zoom / start.zoom;
  const next = {
    ...edit,
    zoom,
    x: to.x + (start.x - from.x) * factor,
    y: to.y + (start.y - from.y) * factor,
  };
  const { x, y } = geometry(next, w, h);
  return { ...next, x, y };
}
export function gesture(points: Point[]) {
  const [a, b = a] = points;
  return {
    x: (a.x + b.x) / 2,
    y: (a.y + b.y) / 2,
    distance: Math.hypot(b.x - a.x, b.y - a.y),
  };
}
