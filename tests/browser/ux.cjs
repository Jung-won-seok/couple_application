const { createQA } = require("./fixture.cjs");
const { spawn } = require("node:child_process"),
  fs = require("node:fs"),
  assert = require("node:assert/strict"),
  path = require("node:path");
const dir = process.cwd(),
  port = 3987,
  apiPort = 54610,
  site = "http://127.0.0.1:" + port;
const wait = (n) => new Promise((r) => setTimeout(r, n));
const tap = (p, name) =>
  p
    .getByRole("button", { name, exact: typeof name === "string" })
    .first()
    .click();
const tab = async (p, i) => {
  await p.locator("nav.tabs button").nth(i).click();
  await wait(220);
};
const shots = process.env.SAITNAL_TEST_SCREENSHOTS;
async function shot(p, name) {
  if (!shots) return;
  fs.mkdirSync(shots, { recursive: true });
  await wait(220);
  await p.screenshot({ path: path.join(shots, name + ".png") });
}
const sizes = [
  [375, 812],
  [390, 844],
  [430, 932],
];
async function main() {
  assert.equal(
    process.env.NEXT_PUBLIC_SUPABASE_URL,
    "http://127.0.0.1:" + apiPort,
  );
  assert.ok(["supabase", "prepare-drive"].includes(process.env.NEXT_PUBLIC_SAITNAL_STORAGE));
  assert.ok(
    !fs
      .readdirSync(dir)
      .some((s) => /^\.env($|\.(local|production|development|test))/.test(s)),
    "Run from a clean local test copy",
  );
  const options = { port, apiPort, dir, appApiPort: apiPort };
  let qa = await createQA(options);
  const startServer = () => spawn(
    process.execPath,
    [
      "node_modules/next/dist/bin/next",
      "start",
      "-H",
      "127.0.0.1",
      "-p",
      String(port),
    ],
    { stdio: "ignore", windowsHide: true },
  );
  let server = startServer();
  async function waitForServer() {
    for (let i = 0; i < 100; i++) {
      if (server.exitCode !== null) throw Error("local Next failed");
      try {
        if ((await fetch(site + "/api/version")).ok) return;
      } catch {}
      await wait(200);
    }
    throw Error("Next startup timeout");
  }
  try {
    await waitForServer();
    if (process.env.NEXT_PUBLIC_SAITNAL_STORAGE === "prepare-drive") {
      const owner = await qa.open("wonseok", { tab: "us", width: 375, height: 812, dpr: 1 });
      let requests = 0;
      owner.on("request", (r) => { if (r.url().endsWith("/api/drive")) requests++; });
      await tap(owner, "Google Drive · 저장소 관리");
      await owner.getByText("Google Drive 연결 준비 중", { exact: true }).waitFor({ timeout: 8000 });
      assert.equal(await owner.getByRole("button", { name: "Google Drive 연결", exact: true }).count(), 0);
      assert.equal(requests, 0);
      await shot(owner, "drive-preparation");
      await qa.close();
      qa = await createQA(options);
      console.log("Drive preparation: existing provider, no premature OAuth requests");
    }
    await require("./maps.cjs")(qa, shot);
    assert.deepEqual(qa.errors, []);
    await qa.close();
    if (fs.existsSync(require("playwright").webkit.executablePath())) {
      qa = await createQA({...options, webkit: true});
      await require("./maps.cjs")(qa, shot, true);
      assert.deepEqual(qa.errors, []);
      await qa.close();
    } else {
      console.log("SKIP map WebKit (browser unavailable)");
    }
    qa = await createQA(options);
    await require("./calendar-album.cjs")(qa, shot, tab);
    await require("./icons.cjs")(qa, shot, tab);
    assert.deepEqual(qa.errors, []);
    // The older journeys deliberately assert exact row counts in a fresh pair.
    await qa.close();
    qa = await createQA(options);
    const ko = await qa.open("wonseok", {
      width: 375,
      height: 812,
      tab: "home",
      dpr: 1,
    });
    const ru = await qa.open("yana", {
      width: 390,
      height: 844,
      tab: "home",
      dpr: 1,
    });
    for (const p of [ko, ru]) {
      await p
        .locator("button")
        .filter({ hasText: "호숫가 산책" })
        .first()
        .click();
      await p.locator("dialog textarea[name=body]").waitFor();
    }
    await tap(ru, "Удалить");
    await ko.locator("textarea[name=body]").fill("오늘 날씨가 참 좋았어");
    await tap(ko, "내 소감 남기기");
    await ko.locator(".moment-row").first().waitFor();
    await tap(ru, "Удалить событие");
    await ru.getByText(/Событие или впечатления изменились/).waitFor();
    assert.equal((await qa.tables("moments")).length, 1);
    assert.equal((await qa.tables("plans")).length, 1);
    await shot(ru, "01-safe");
    await tap(ru, "Закрыть");
    let momentWrites = 0,
      interrupted = false;
    await ko.route("**/rest/v1/**", async (route) => {
      const request = route.request();
      if (
        request.method() === "POST" &&
        request.url().includes("/change_my_moment")
      ) {
        momentWrites++;
        interrupted = true;
      }
      if (interrupted && request.method() === "GET")
        return route.abort("internetdisconnected");
      return route.fallback();
    });
    await ko.locator("textarea[name=body]").fill("산책하기 좋은 날");
    await tap(ko, "내 소감 수정");
    await ko
      .locator("dialog")
      .getByText(/동기화 대기 중/)
      .waitFor({ timeout: 16000 })
      .catch(async (error) => {
        console.log("moment writes", momentWrites, "delayed", interrupted);
        await shot(ko, "03-debug");
        throw error;
      });
    await shot(ko, "03-moment");
    interrupted = false;
    await ko.evaluate(() => window.dispatchEvent(new Event("online")));
    await ko
      .locator("dialog .moment-row")
      .getByText("산책하기 좋은 날")
      .waitFor({ timeout: 5000 });
    assert.equal(momentWrites, 1);
    assert.equal((await qa.tables("moments")).length, 1);
    await ko.unroute("**/rest/v1/**");
    await tap(ko, "닫기");
    console.log("01 protected, 03 one moment update after offline recovery");
    for (const p of [ko, ru]) {
      const russian = p === ru;
      await tab(p, 1);
      for (const [width, height] of sizes) {
        await p.setViewportSize({ width, height });
        await tap(p, russian ? "Добавить" : "일정 추가");
        await p.locator("dialog input[name=title]").fill("test");
        const memo = p.locator("dialog textarea[name=memo]");
        await memo.evaluate((el) =>
          el.scrollIntoView({ block: "center", behavior: "instant" }),
        );
        await wait(240);
        const box = await memo.boundingBox();
        await shot(p, "02-" + (russian ? "ru" : "ko") + width);
        for (const y of [5, box.height / 2, box.height - 5]) {
          const xy = [Math.floor(box.x + box.width / 2), Math.floor(box.y + y)];
          assert.equal(
            await p.evaluate(
              ([x, y]) => document.elementFromPoint(x, y)?.getAttribute("name"),
              xy,
            ),
            "memo",
            JSON.stringify([width, russian, xy]),
          );
          await p.touchscreen.tap(...xy);
          assert.ok(await memo.evaluate((n) => n === document.activeElement));
        }
        assert.equal((await qa.tables("plans")).length, 1);
        p.once("dialog", (d) => d.accept());
        await tap(p, russian ? "Закрыть" : "닫기");
        await wait(220);
      }
    }
    console.log("02 18 touches, no write");
    await ko.setViewportSize({ width: 375, height: 812 });
    await tap(ko, "일정 추가");
    await ko.locator("input[name=title]").fill("산책");
    await tap(ko, "장소 추가");
    await wait(240);
    await ko.goBack();
    await wait(250);
    assert.equal(await ko.locator("dialog[open]").count(), 1);
    ko.once("dialog", (d) => d.dismiss());
    await ko.goBack();
    await wait(240);
    assert.equal(await ko.locator("input[name=title]").inputValue(), "산책");
    ko.once("dialog", (d) => d.accept());
    await ko.goBack();
    await wait(250);
    assert.deepEqual(
      await ko.evaluate(() => [
        document.querySelectorAll("dialog[open]").length,
        document.body.style.overflow,
      ]),
      [0, ""],
    );
    const touch = await ko.context().newCDPSession(ko);
    await touch.send("Input.dispatchTouchEvent", {
      type: "touchStart",
      touchPoints: [{ x: 180, y: 692 }],
    });
    for (let y = 670; y >= 168; y -= 25) {
      await touch.send("Input.dispatchTouchEvent", {
        type: "touchMove",
        touchPoints: [{ x: 180, y }],
      });
      await wait(16);
    }
    await touch.send("Input.dispatchTouchEvent", {
      type: "touchEnd",
      touchPoints: [],
    });
    await wait(450);
    assert.ok(
      await ko.evaluate(
        () =>
          document.documentElement.scrollHeight <= innerHeight || scrollY > 0,
      ),
    );
    console.log("04 guarded back");
    await tap(ko, "일정 추가");
    await ko.locator("input[name=title]").fill("저녁 산책");
    let posts = 0,
      cut = false;
    await ko.route("**/rest/v1/**", (route) => {
      if (
        route.request().method() === "POST" &&
        route.request().url().includes("/plans")
      ) {
        posts++;
        cut = true;
      }
      if (cut && route.request().method() === "GET")
        return route.fulfill({
          status: 403,
          json: { message: "permission denied", code: "42501" },
        });
      return route.fallback();
    });
    await tap(ko, "일정 저장");
    await ko
      .locator("dialog")
      .getByText(/일정을 저장했어요/)
      .waitFor();
    await ko
      .locator("dialog")
      .getByText(/조회 권한을 확인/)
      .waitFor({ timeout: 3200 });
    await shot(ko, "03-waiting");
    cut = false;
    await tap(ko, "다시 불러오기");
    await ko.locator("dialog h2").getByText("저녁 산책").waitFor();
    assert.equal(posts, 1);
    assert.equal((await qa.tables("plans")).length, 2);
    await tap(ko, "닫기");
    await wait(300);
    console.log("03 saved once");
    const journeys = require("./journeys.cjs");
    await journeys.pair(qa, ko, ru, shot, tab);
    await require("./shared.cjs").shared(qa, ko, ru, shot, tab);
    await require("./links.cjs")(qa, shot, tab);
    await require("./device.cjs")(qa, shot, tab);
    await journeys.album(qa, ko, shot, tab);
    const uploader = await qa.open("wonseok", {
      width: 375,
      height: 812,
      tab: "home",
      dpr: 1,
    });
    await uploader.route("**/api/drive", (r) =>
      r.fulfill({ status: 507, json: { reason: "b", blocked: true } }),
    );
    await journeys.transfer(qa, uploader, shot, tab);
    for (const dest of ["album", "calendar"]) {
      const offline = await qa.open("yana", {
        width: 375,
        height: 812,
        tab: dest,
        standalone: true,
        dpr: 1,
        serviceWorkers: "allow",
      });
      await offline.route("**/api/drive", (r) =>
        r.fulfill({ status: 507, json: { reason: "b", blocked: true } }),
      );
      await offline.waitForFunction(
        () => !!navigator.serviceWorker.controller,
        null,
        { timeout: 8000 },
      );
      const context = offline.context();
      await offline.waitForFunction(() => localStorage.getItem("saitnal:language") === "ru");
      // Browser offline emulation alone can leave a worker connected to
      // localhost. Stop only our fixture HTTP server and verify real loss.
      const closed = require("node:events").once(server, "exit");
      server.kill();
      await closed;
      await assert.rejects(fetch(site + "/api/version"));
      await context.setOffline(true);
      await offline.reload({ waitUntil: "domcontentloaded" });
      console.log("offline", dest, await offline.title(), await offline.locator("a").allTextContents());
      await offline
        .getByRole("link", { name: "Подключиться снова" })
        .waitFor({ timeout: 4000 });
      const cached = await offline.evaluate(async () => {
        const paths = [];
        for (const name of await caches.keys()) {
          for (const req of await (await caches.open(name)).keys())
            paths.push(new URL(req.url).pathname);
        }
        return paths;
      });
      assert.ok(cached.includes("/offline.html"));
      assert.ok(cached.every(path => ["/offline.html", "/__display_language"].includes(path)));
      server = startServer();
      await waitForServer();
      await context.setOffline(false);
      await offline.locator("a").click();
      await offline.locator("nav.tabs").waitFor({ timeout: 9000 });
      assert.equal(new URL(offline.url()).hash, "#" + dest);
      await offline.context().close();
    }
    console.log("32 offline restored two tabs");
    assert.deepEqual(qa.errors, []);
  } finally {
    if (server.exitCode === null && !server.signalCode) server.kill();
    await qa.close();
  }
}
main().catch((e) => {
  console.error(e.message.slice(0, 800));
  process.exitCode = 1;
});
