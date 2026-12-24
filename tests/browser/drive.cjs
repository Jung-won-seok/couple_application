// An independent Drive build and a synthetic Postgres/auth fixture only.
const { createQA } = require("./fixture.cjs");
const { spawn } = require("node:child_process");
const { setTimeout: wait } = require("node:timers/promises");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { chromium, webkit } = require("playwright");
const port = 3988,
  apiPort = 54611,
  site = "http://127.0.0.1:" + port;
const dir = process.cwd();
const click = (p, name) =>
  p.getByRole("button", { name, exact: true }).first().click({ timeout: 7500 });
async function snapshot(p, name) {
  await wait(350);
  const overflow = await p.evaluate(() =>
    [
      ...document.querySelectorAll(
        "dialog[open],dialog[open] details[open],dialog[open] button",
      ),
    ]
      .filter((e) => e.clientWidth > 0 && e.scrollWidth > e.clientWidth + 3)
      .map((e) => e.tagName),
  );
  assert.deepEqual(overflow, []);
  if (process.env.SAITNAL_TEST_SCREENSHOTS) {
    const out = process.env.SAITNAL_TEST_SCREENSHOTS;
    fs.mkdirSync(out, { recursive: true });
    await p.screenshot({ path: path.join(out, name + ".png") });
  }
}
async function run() {
  assert.equal(process.env.SAITNAL_DRIVE_MOCK, "1");
  assert.equal(process.env.NEXT_PUBLIC_SAITNAL_STORAGE, "drive");
  assert.equal(
    process.env.NEXT_PUBLIC_SUPABASE_URL,
    "http://127.0.0.1:" + apiPort,
  );
  assert.equal(process.env.SAITNAL_DRIVE_ORIGIN, site);
  assert.ok(
    !fs
      .readdirSync(dir)
      .some((s) => /^\.env($|\.(local|production|development|test))/.test(s)),
  );
  const sample = await require("sharp")({
    create: { width: 128, height: 160, channels: 3, background: "#9abced" },
  })
    .jpeg()
    .toBuffer();
  const start = (...args) =>
    spawn(process.execPath, args, { stdio: "inherit", windowsHide: true });
  const app = start(
    "node_modules/next/dist/bin/next",
    "start",
    "-H",
    "127.0.0.1",
    "-p",
    String(port),
  );
  const gateway = start(
    "--experimental-strip-types",
    "scripts/drive-gateway.mjs",
  );
  try {
    for (let i = 0; i < 100; i++) {
      try {
        if ((await fetch(site + "/api/version")).ok) break;
      } catch {}
      await wait(200);
    }
    for (const engine of [chromium, webkit]) {
      if (engine === webkit && !fs.existsSync(webkit.executablePath())) {
        console.log("WebKit unavailable");
        continue;
      }
      const qa = await createQA({
        dir,
        port,
        apiPort,
        appApiPort: apiPort,
        webkit: engine === webkit,
        drive: true,
      });
      try {
        const { users } = qa;
        await qa.query(
          "update members set locale=case when slot=1 then 'ko' else 'ru' end",
        );
        const owner = await qa.open("wonseok", {
          tab: "us",
          width: 375,
          height: 812,
          standalone: true,
          dpr: 1,
        });
        const partner = await qa.open("yana", {
          tab: "us",
          width: 375,
          height: 812,
          dpr: 1,
        });
        const tag = engine.name();
        for (const p of [owner, partner]) {
          p.setDefaultTimeout(8000);
          p.on("response", (res) => {
            if (res.url().endsWith("/api/drive") && !res.ok())
              console.log("private control", res.status());
          });
        }
        await click(owner, "Google Drive · 저장소 관리");
        await click(owner, "Google Drive 연결");
        await owner.getByText("연결됨", { exact: true }).waitFor();
        assert.equal(
          await partner.getByText(/Google Диск · Хранилище/).count(),
          0,
        );
        await partner.locator("nav.tabs button").nth(3).click();
        await click(partner, "Добавить фото и видео");
        await partner
          .locator("input[type=file]")
          .first()
          .setInputFiles({
            name: "synthetic.jpg",
            mimeType: "image/jpeg",
            buffer: sample,
          });
        const consent = partner.getByRole("button", {
          name: "Согласна на тестовое хранение",
        });
        await consent.waitFor();
        for (const width of [375, 390, 430]) {
          for (const [p, lang] of [
            [owner, "ko"],
            [partner, "ru"],
          ]) {
            await p.setViewportSize({ width, height: 844 });
            await snapshot(p, "drive-" + tag + "-" + lang + "-" + width);
          }
        }
        let settingsReloads = 0;
        partner.on("request", (request) => {
          if (request.url().endsWith("/api/drive") && request.method() === "POST" &&
              request.postDataJSON()?.action === "settings") settingsReloads++;
        });
        await consent.click();
        await partner.getByText("Тестовые оригиналы хранятся только локально.").waitFor();
        await click(partner, "В альбом · 1");
        for (let n = 0; n < 100 && !(await qa.tables("media")).length; n++)
          await wait(200);
        assert.equal(settingsReloads, 0, "consent must not trigger another settings request on this form");
        const rows = await qa.tables("media");
        assert.equal(rows.length, 1);
        const [item] = rows;
        assert.equal(item.author_id, users[1].id);
        assert.match(item.path, /\/drive\//);
        assert.equal(qa.files.size, 0);
        const { driveWorker } = await import("../../lib/server/driveWorker.ts");
        const { localDriveConfig } = await import(
          "../../lib/server/driveLocal.ts"
        );
        const worker = await driveWorker(localDriveConfig());
        for (const job of ["stage", "poster"])
          assert.deepEqual(await worker.runOnce(), { job, status: "done" });
        await owner.reload();
        await owner.locator("nav.tabs button").nth(3).click();
        const card = owner.locator('[data-media="' + item.id + '"]');
        await card.waitFor();
        await owner.waitForFunction(
          () => document.querySelector("[data-media] img")?.naturalWidth > 0,
        );
        await card.click();
        await owner.waitForFunction(() =>
          [...document.querySelectorAll("dialog img")].some(
            (e) => e.naturalHeight === 160,
          ),
        );
        assert.deepEqual(qa.errors, []);
        if (engine === chromium) {
          await require("./device.cjs")(qa, snapshot, async (page, index) => {
            await page.locator("nav.tabs button").nth(index).click();
            await wait(220);
          });
          assert.deepEqual(qa.errors, []);
        }
        console.log(
          tag,
          "KO/RU 375/390/430, independent consent, Drive-only upload, preview and cross-session original passed",
        );
      } finally {
        await qa.close();
      }
    }
  } finally {
    app.kill();
    gateway.kill();
  }
}
run().catch((e) => {
  console.error(e.message.slice(0, 500));
  process.exitCode = 1;
});
