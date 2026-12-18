// Original artwork, drawn in the same 100-unit grid as scripts/app-icon.svg.
const heart =
  '<path d="M0 30 C-6 24-35 7-35-10 C-35-30-12-35 0-21 C12-35 35-30 35-10 C35 7 6 24 0 30Z" fill="url(#love)"/><path d="M-26-9Q-25-18-17-19" fill="none" stroke="#fff" stroke-width="5" opacity=".72" stroke-linecap="round"/>';
const star = (x, y, r) =>
  `<path transform="translate(${x} ${y}) scale(${r})" fill="#fffbe1" d="M0-6Q1-1 5 0Q1 1 0 6Q-1 1-5 0Q-1-1 0-6"/>`;
const gradient = (id, a, b) =>
  `<linearGradient id="${id}" x2=".8" y2="1"><stop stop-color="${a}"/><stop offset="1" stop-color="${b}"/></linearGradient>`;
const group = (x, y, s, angle, body) =>
  `<g transform="translate(${x} ${y}) rotate(${angle}) scale(${s})">${body}</g>`;
function face(bunny, smile = false) {
  const ears = bunny
    ? `
  <path d="M-15-10C-28-46-8-50-4-16H2C2-49 23-47 13-10Z" fill="#fffdfb"/>
  <path d="M-11-14Q-17-36-13-32Q-10-28-9-14 M7-14Q7-33 11-31Q13-28 9-14" fill="#ffbfd5" stroke="#ffbfd5" stroke-width="2"/>`
    : `
  <path d="M-13-15C-24-24-32 4-25 9Q-20 12-13 5H13Q21 13 26 8C32 1 22-22 13-15Z" fill="url(#ears)"/>`;
  return (
    ears +
    `<rect x="-20" y="-18" width="40" height="37" rx="16" fill="${bunny ? "#fffdfb" : "url(#fur)"}"/>
 ${bunny ? '<path fill="#9757df" d="M10-13Q-2-23 1-10Q2-5 10-10Q18 0 19-12Q20-17 10-13"/><circle fill="#d994fa" cx="10" cy="-11.8" r="3.1"/>' : '<ellipse cx="0" cy="9" rx="9" ry="7.5" fill="#fff4db"/>'}
 <g fill="#44334a">${smile ? '<path d="M-11 2Q-8-3-5 2M5 2Q8-3 11 2" stroke="#44334a" stroke-width="1.8" stroke-linecap="round" fill="none"/>' : '<ellipse cx="-7.6" cy="1" rx="2" ry="2.55"/><ellipse cx="7.6" cy="1" rx="2" ry="2.55"/>'}
 <path d="M-2.5 5C-2.6 3 2.6 3 2.5 5Q0 10-2.5 5Z"/>
 <path d="M-4 8Q-2 11 0 8Q2 11 4 8M0 8V6" stroke="#44334a" fill="none" stroke-linecap="round" stroke-width="1.4"/></g>
 <g fill="#ff9ca7"><ellipse cx="-12" cy="7" rx="3.6" ry="2.4"/><ellipse cx="12" cy="7" rx="3.6" ry="2.4"/></g>`
  );
}
const colors = {
  puppy: ["#a7edff", "#4896f3"],
  bunny: ["#e7d2ff", "#9872ea"],
  duo: ["#ffdcb1", "#ff8f98"],
  hug: ["#ffd0ef", "#ed679b"],
  pink: ["#fff5df", "#ffc4d6"],
  dusk: ["#e5faff", "#ddbfff"],
  date: ["#78c8ff", "#6260d8"],
  film: ["#ffe4b2", "#fa997a"],
  logo: ["#767aff", "#4831be"],
  night: ["#42397f", "#171535"],
  pastel: ["#a0f1e7", "#ffcae4"],
};
function drawing(id) {
  const pair =
    group(67, 52, 1, 8, face(true, id === "hug")) +
    group(32, 52, 0.94, -10, face(false, id === "hug"));
  switch (id) {
    case "puppy":
      return (
        star(21, 19, 0.8) +
        star(80, 73, 1) +
        group(50, 51, 1.47, -8, face(false)) +
        group(71, 26, 0.31, 14, heart)
      );
    case "bunny":
      return (
        star(22, 43, 0.85) +
        star(77, 22, 1) +
        group(50, 63, 1.31, 6, face(true)) +
        group(21, 74, 0.26, -16, heart)
      );
    case "duo":
      return pair + group(50, 77, 0.35, 0, heart) + star(28, 22, 1);
    case "hug":
      return (
        pair +
        group(50, 72, 0.68, 0, heart) +
        '<g fill="#fff3d9"><circle cx="30" cy="70" r="6"/><circle cx="70" cy="70" r="6" fill="white"/></g>' +
        star(28, 20, 0.85)
      );
    case "pink":
    case "dusk":
      return (
        group(50, 51, 1, -9, heart) + star(16, 25, 0.85) + star(82, 68, 1.15)
      );
    case "date":
      return (
        '<rect x="17" y="23" width="66" height="60" rx="13" fill="#4545b8"/><rect x="17" y="20" width="66" height="60" rx="13" fill="#fff"/><path d="M17 33Q17 20 30 20H70Q83 20 83 33V38H17" fill="#ff8194"/><path d="M33 16V27M67 16V27" stroke="#513f85" stroke-width="6" stroke-linecap="round"/>' +
        group(50, 58, 0.53, 0, heart)
      );
    case "film":
      return '<rect x="22" y="21" width="13" height="12" rx="3" fill="#564961"/><path d="M40 30L46 19H62L68 30" fill="#463953"/><rect x="13" y="27" width="74" height="50" rx="11" fill="#fffae8"/><path d="M13 41H87V66H13" fill="#51425e"/><circle cx="52" cy="52" r="19" fill="#282741" stroke="#fff4ed" stroke-width="4"/><circle cx="52" cy="52" r="12" fill="url(#lens)"/><circle cx="48" cy="47" r="4" fill="white"/><circle cx="77" cy="35" r="3" fill="#ff675d"/>';
    case "logo":
      return (
        group(
          38,
          46,
          1,
          -14,
          '<rect x="-21" y="-25" width="42" height="50" rx="11" fill="#a7e9ff"/>',
        ) +
        group(
          61,
          53,
          1,
          13,
          '<rect x="-21" y="-25" width="42" height="50" rx="11" fill="#fff"/>' +
            group(0, 0, 0.43, 0, heart),
        )
      );
    case "night":
      return (
        '<path fill="#fff2b3" d="M46 13A22 22 0 1 0 62 47Q32 48 46 13Z"/>' +
        star(68, 24, 1.3) +
        star(17, 43, 0.78) +
        star(84, 57, 1) +
        group(65, 67, 0.76, 9, face(true)) +
        group(37, 67, 0.72, -7, face(false, true))
      );
    case "pastel":
      return (
        '<circle cx="23" cy="27" r="17" fill="#fff5c5"/><circle cx="78" cy="76" r="19" fill="#dabffa"/><path d="M19 55Q18 42 34 42C40 17 75 26 72 46C94 45 92 73 73 73H27C10 73 10 57 19 55Z" fill="white"/>' +
        group(50, 53, 0.44, 0, heart) +
        star(78, 23, 1)
      );
    default:
      throw Error("Invalid theme");
  }
}
export function art(id, mask = false) {
  const [a, b] = colors[id];
  const cool = ["dusk", "logo", "pastel"].includes(id);
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" width="1024" height="1024">
 <defs>${gradient("bg", a, b)}${gradient("love", cool ? "#47c7ff" : "#ff8697", cool ? "#8339df" : "#e92b66")}${gradient("fur", "#fff1c4", "#ffc781")}${gradient("ears", "#c7824d", "#984f31")}${gradient("lens", "#93e3ff", "#6962d6")}</defs>
 <rect width="100" height="100" fill="url(#bg)"/><circle cx="5" cy="0" r="50" fill="white" opacity=".13"/>
 ${mask ? group(12, 12, 0.76, 0, drawing(id)) : drawing(id)}</svg>`;
}
