import { mkdir, readFile, writeFile, copyFile } from "node:fs/promises";
import sharp from "sharp";
import { art } from "./icon-art.mjs";
import { themes, themePath, assets, sizes } from "../lib/appIcons.ts";

// Install pages are public and cookie-independent. No photo, user or session
// is ever accepted as an input. Change assets' version when the artwork changes.
const base = JSON.parse(await readFile("public/manifest.webmanifest", "utf8"));
const source = await readFile("scripts/app-icon.svg", "utf8");
const existing = {
  180: "apple-touch-icon",
  192: "icon-192",
  512: "icon-512",
  maskable: "icon-maskable",
};
await mkdir("public" + assets, { recursive: true });
await writeFile(
  "public" + assets + "/launch.js",
  `
if (navigator.standalone || matchMedia("(display-mode: standalone)").matches) location.replace("/");
`,
);
for (const [id, ko, ru] of themes) {
  const path = themePath(id);
  const dir = "public" + path;
  await mkdir(dir, { recursive: true });
  for (const size of sizes) {
    const out = dir + "/" + size + ".png";
    if (id === "default" && existing[size]) {
      await copyFile("public/" + existing[size] + ".png", out);
      continue;
    }
    const input = id === "default" ? source : art(id, size === "maskable");
    await sharp(Buffer.from(input), { density: 144 })
      .resize(size === "maskable" ? 512 : size)
      .png()
      .toFile(out);
  }
  const manifest = {
    ...base,
    icons: base.icons.map((icon) => ({
      ...icon,
      src:
        path +
        "/" +
        (icon.purpose === "maskable" ? "maskable" : icon.sizes.split("x")[0]) +
        ".png",
    })),
  };
  await writeFile(dir + "/manifest.webmanifest", JSON.stringify(manifest));
  for (const lang of ["ko", "ru"]) {
    const russian = lang === "ru";
    const steps = russian
      ? [
          "Открой эту страницу в Safari.",
          "Нажми «Поделиться» → «На экран Домой».",
          "Проверь значок, включи «Открывать как веб-приложение» и нажми «Добавить».",
        ]
      : [
          "Safari에서 이 페이지를 열어 주세요.",
          "공유 → 홈 화면에 추가를 눌러요.",
          "아이콘을 확인하고 ‘웹 앱으로 열기’를 켠 뒤 추가하세요.",
        ];
    await writeFile(
      dir + "/" + lang + ".html",
      `<!doctype html><html lang="${lang}"><head>
  <meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
  <meta name="robots" content="noindex"><meta name="apple-mobile-web-app-capable" content="yes">
  <meta name="apple-mobile-web-app-title" content="사잇날"><title>사잇날</title>
  <link rel="apple-touch-icon" sizes="180x180" href="${path}/180.png">
  <link rel="icon" href="${path}/192.png"><link rel="manifest" href="${path}/manifest.webmanifest">
  <script src="${assets}/launch.js"></script>
  <style>body{margin:0;padding:calc(42px + env(safe-area-inset-top)) 20px 50px;font:16px/1.6 system-ui,sans-serif;background:#f6f5ff;color:#27234b;text-align:center}main{max-width:390px;margin:auto}img{border-radius:23%;box-shadow:0 10px 26px #34315a22}h1{font-size:22px}ol{background:white;border-radius:22px;padding:22px 22px 22px 46px;text-align:left}li+li{margin-top:14px}li::marker,a{color:#4843ba;font-weight:bold}p{color:#544f6d}a{display:block;padding:16px}</style></head>
  <body><main><img src="${path}/192.png" width="104" height="104" alt=""><h1>사잇날 · ${russian ? ru : ko}</h1>
  <ol>${steps.map((s) => "<li>" + s + "</li>").join("")}</ol>
  <p>${russian ? "Не удаляй старый значок, пока не проверишь запуск и вход. Может потребоваться новый вход." : "새 아이콘으로 실행과 로그인을 확인할 때까지 기존 아이콘을 지우지 마세요. 다시 로그인해야 할 수 있어요."}</p>
  <a href="/">${russian ? "Открыть 사잇날" : "사잇날 열기"}</a></main></body></html>`,
    );
  }
}
