const assert = require("node:assert/strict");
const sharp = require("sharp");
const { randomUUID } = require("node:crypto");
const tap = (p, name) => p.getByRole("button", { name, exact: true }).click();
const sheet = (p) => p.locator("dialog[open]").last();

module.exports = async function icons(qa, shot, tab) {
  const { themes, installPath, themePath, sizes } =
    await import("../../lib/appIcons.ts");
  const people = [];
  const jpeg = await sharp({
    create: { width: 380, height: 740, channels: 3, background: "#ecabcf" },
  })
    .composite([
      {
        input: Buffer.from(
          '<svg width="380" height="740"><rect fill="#756ac7" width="180" height="740"/><circle cx="205" cy="345" r="107" fill="#ffce75"/></svg>',
        ),
      },
    ])
    .withMetadata({ exif: { IFD0: { Copyright: "synthetic private" } } })
    .jpeg()
    .toBuffer();
  const user = qa.users[0];
  const path = qa.room + "/" + user.id + "/" + randomUUID() + ".jpg";
  await qa.asUser(user, async (tx) => {
    await tx.query(
      "insert into storage.objects(bucket_id,name,owner_id,metadata) values('saitnal-media',$1,$2,$3)",
      [
        path,
        user.id,
        JSON.stringify({ mimetype: "image/jpeg", size: jpeg.length }),
      ],
    );
    await tx.query(
      "insert into media(couple_id,path,mime,day,caption,fourcut) values($1,$2,'image/jpeg',current_date,'Icon test strip',true)",
      [qa.room, path],
    );
  });
  qa.files.set(path, { buff: jpeg, mime: "image/jpeg" });
  const tallies = async () =>
    Promise.all(
      ["media", "plans", "place_media"].map(
        async (t) => (await qa.tables(t)).length,
      ),
    );
  const before = await tallies();
  try {
    for (const [id] of themes) {
      const path = themePath(id);
      const manifest = await (
        await fetch(qa.site + path + "/manifest.webmanifest")
      ).json();
      for (const key of ["id", "start_url", "scope"])
        assert.equal(manifest[key], "/");
      assert.equal(manifest.display, "standalone");
      for (const entry of manifest.icons)
        assert.ok(entry.src.startsWith(path + "/"));
      for (const size of sizes) {
        const response = await fetch(qa.site + path + "/" + size + ".png");
        assert.equal(response.status, 200);
        const { width, height } = await sharp(
          Buffer.from(await response.arrayBuffer()),
        ).metadata();
        const n = size === "maskable" ? 512 : size;
        assert.deepEqual([width, height], [n, n]);
      }
    }
    console.log("All 12 manifests and 60 public icon variants verified");
    const open = async (p, ru) => {
      await tap(p, ru ? "Значок приложения" : "앱 아이콘 변경");
      await sheet(p)
        .locator("fieldset:enabled button[aria-pressed]")
        .nth(11)
        .waitFor();
    };
    const fits = async (p) =>
      assert.equal(
        await sheet(p).evaluate(
          (el) =>
            el.scrollWidth <= el.clientWidth + 1 &&
            document.documentElement.scrollWidth <= innerWidth,
        ),
        true,
      );
    for (const ru of [false, true]) {
      const lang = ru ? "ru" : "ko";
      const p = await qa.open(ru ? "yana" : "wonseok", {
        tab: "us",
        width: 375,
        height: 812,
        dpr: 1,
        standalone: ru,
      });
      people.push(p);
      await open(p, ru);
      const modal = sheet(p);
      const buttons = modal.locator("button[aria-pressed]");
      assert.equal(await buttons.count(), 12);
      assert.equal(await buttons.first().getAttribute("aria-pressed"), "true");
      for (const [width, height] of [
        [375, 812],
        [390, 844],
        [430, 932],
      ]) {
        await p.setViewportSize({ width, height });
        await fits(p);
        await shot(p, "icons-" + lang + width);
      }
      await p.setViewportSize({ width: 375, height: 812 });
      for (const [i, [key]] of themes.entries()) {
        await buttons.nth(i).click();
        await modal
          .locator(
            "fieldset:enabled button[aria-pressed=true] img[src='" +
              themePath(key) +
              "/192.png']",
          )
          .waitFor();
      }
      const theme = ru ? "bunny" : "puppy";
      await buttons.nth(ru ? 2 : 1).click();
      await tap(modal, ru ? "Как добавить" : "홈 화면 적용 방법");
      assert.equal(
        await modal.locator("a").getAttribute("href"),
        qa.site + installPath(theme, lang),
      );
      await fits(p);
      await shot(p, "install-" + lang);
      const install = await p.context().newPage();
      await install.goto(qa.site + installPath(theme, lang));
      if (ru) await install.locator("nav.tabs").waitFor();
      else {
        assert.equal(
          await install
            .locator("link[rel=apple-touch-icon]")
            .getAttribute("href"),
          themePath(theme) + "/180.png",
        );
        await shot(install, "installer");
      }
      await install.close();
      await tap(modal, ru ? "К значкам" : "아이콘 목록으로");
      const file = modal.locator("input[type=file]:not([capture])");
      assert.equal(
        await modal.locator('input[capture="environment"]').count(),
        1,
      );
      await file.setInputFiles({
        name: "bad.heic",
        mimeType: "image/heic",
        buffer: Buffer.from("0000ftypheicinvalid"),
      });
      await modal.getByText(/HEIC/).waitFor();
      await file.setInputFiles({
        name: "test.jpg",
        mimeType: "image/jpeg",
        buffer: jpeg,
      });
      const crop = modal.locator("canvas").first();
      await crop.waitFor();
      for (const [width, height] of [
        [375, 812],
        [390, 844],
        [430, 932],
      ]) {
        await p.setViewportSize({ width, height });
        await fits(p);
        await shot(p, "editor-" + lang + width);
      }
      const rect = await crop.boundingBox();
      const x = rect.x + rect.width / 2,
        y = rect.y + rect.height / 2;
      const hash = () => crop.evaluate((c) => c.toDataURL());
      const orig = await hash();
      await p.mouse.move(x, y);
      await p.mouse.down();
      await p.mouse.move(x, y - 55, { steps: 4 });
      await p.mouse.up();
      assert.ok((await hash()) !== orig);
      if (!ru) {
        const dev = await p.context().newCDPSession(p);
        const touch = (type, d) =>
          dev.send("Input.dispatchTouchEvent", {
            type,
            touchPoints: d
              ? [
                  { x: x - d, y, id: 1 },
                  { x: x + d, y, id: 2 },
                ]
              : [],
          });
        await touch("touchStart", 25);
        await touch("touchMove", 55);
        await touch("touchEnd", 0);
        await p.waitForFunction(
          () =>
            Number.parseInt(
              document.querySelector("dialog output").textContent,
            ) > 130,
        );
        await dev.detach();
      }
      await tap(modal, ru ? "Поворот 90°" : "90° 회전");
      await tap(modal, ru ? "Сбросить" : "초기화");
      assert.ok((await hash()) === orig);
      await modal.locator("input[type=range]").first().fill("1.5");
      await modal.locator("input[type=range]").last().fill("5");
      await tap(modal, ru ? "Зайка" : "강아지");
      await shot(p, "decorated-" + lang);
      await tap(
        modal,
        ru ? "Сохранить и продолжить" : "저장 후 적용 방법 보기",
      );
      await modal.locator("a[download]").waitFor();
      await tap(modal, ru ? "Веб · Тест" : "웹 앱 · 실험");
      const localUrl = await modal
        .locator("a:not([download])")
        .getAttribute("href");
      assert.equal(localUrl, qa.site + "/photo-icon.html?lang=" + lang);
      if (!ru) {
        const installer = await p.context().newPage();
        const sent = [];
        installer.on("request", (req) => {
          if (
            req.method() !== "GET" ||
            (/^https?:/.test(req.url()) && req.url().includes("data:image"))
          )
            sent.push(req.method());
        });
        await installer.goto(localUrl);
        const picker = installer.locator("#file");
        const icon = installer.locator("link[rel=apple-touch-icon]");
        const png = await sharp(jpeg).resize(512, 512).png().toBuffer();
        await picker.setInputFiles({
          name: "edited.png",
          mimeType: "image/png",
          buffer: png,
        });
        await installer.locator("#steps").waitFor();
        const href = await icon.getAttribute("href");
        assert.match(href, /^data:image\/png;base64,/);
        const meta = await sharp(
          Buffer.from(href.split(",")[1], "base64"),
        ).metadata();
        assert.deepEqual(
          [meta.width, meta.height, meta.exif],
          [180, 180, undefined],
        );
        assert.equal(installer.url(), localUrl);
        await picker.setInputFiles({
          name: "bad.png",
          mimeType: "image/png",
          buffer: jpeg,
        });
        await installer.getByText(/180·192/).waitFor();
        assert.equal(await icon.count(), 0);
        assert.deepEqual(sent, []);
        await installer.close();
      }
      await modal.locator("img[width='72'][src^='blob:']").waitFor();
      await p.reload();
      await tab(p, 4);
      await open(p, ru);
      await modal.locator("fieldset img[width='68'][src^='blob:']").waitFor();
      if (!ru)
        await p.evaluate(() => {
          Object.defineProperty(navigator, "canShare", { value: () => true });
          Object.defineProperty(navigator, "share", {
            value: async ({ files }) => {
              window.shared = files.map((f) => [f.name, f.type]);
            },
          });
        });
      await tap(modal, ru ? "Как добавить" : "홈 화면 적용 방법");
      assert.equal(await modal.locator("a:not([download])").count(), 0);
      if (!ru) {
        await tap(modal, "저장·공유");
        assert.deepEqual(await p.evaluate(() => window.shared), [
          ["saitnal-1024.png", "image/png"],
        ]);
      }
      for (const size of sizes) {
        await modal.locator("select").selectOption(String(size));
        const link = modal.locator("a[download='saitnal-" + size + ".png']");
        await link.waitFor();
        const data = await link.evaluate(async (a) => {
          const blob = await (await fetch(a.href)).blob();
          const bmp = await createImageBitmap(blob);
          return [
            bmp.width,
            bmp.height,
            blob.type,
            (await blob.text()).includes("synthetic private"),
          ];
        });
        const n = size === "maskable" ? 512 : size;
        assert.deepEqual(data, [n, n, "image/png", false]);
      }
      await fits(p);
      await shot(p, "shortcut-" + lang);
      await tap(modal, ru ? "К значкам" : "아이콘 목록으로");
      if (!ru) {
        await tap(modal, "저장한 아이콘 편집");
        await crop.waitFor();
        await tap(modal, "취소");
        await modal.locator("fieldset img[width='68'][src^='blob:']").waitFor();
        let reads = 0;
        p.on("request", (req) => {
          if (
            req.url().includes("/storage/v1/object/sign/") &&
            req.method() === "GET" &&
            !req.url().includes(".thumb.")
          )
            reads++;
        });
        await tap(modal, "커플 앨범에서 선택");
        await tap(modal, "인생네컷");
        await modal.getByRole("button", { name: "Icon test strip" }).waitFor();
        assert.equal(reads, 0);
        await tap(modal, "Icon test strip");
        await crop.waitFor();
        assert.equal(reads, 1);
        await tap(modal, "취소");
        await modal.locator("fieldset img[width='68'][src^='blob:']").waitFor();
      }
      console.log(
        "Icon themes, install links, editor, local file, privacy and export sizes",
        lang,
      );
    }
    const [ko, ru] = people;
    await tap(sheet(ko), "기본 아이콘으로 복원");
    await sheet(ko)
      .locator("button[aria-pressed=true] img[src*='/default/']")
      .waitFor();
    await sheet(ru).locator("fieldset img[width='68'][src^='blob:']").waitFor();
    await tap(sheet(ru), "Закрыть");
    await ru.locator(".account-button").click();
    await tap(sheet(ru), "Выйти");
    await ru.locator("label[data-person=won]").click();
    await ru.locator("input[name=password]").fill(qa.loginPin);
    await ru.getByRole("button", { name: /^(로그인|Войти)$/ }).click();
    await tab(ru, 4);
    await open(ru, false);
    await sheet(ru)
      .locator("button[aria-pressed=true] img[src*='/default/']")
      .waitFor();
    assert.equal(await sheet(ru).locator("img[src^='blob:']").count(), 0);
    console.log("Same browser after sign out never displays partner's picture");
    assert.deepEqual(await tallies(), before);
    console.log(
      "Album original requested once, reset and two isolated users passed",
    );
  } catch (e) {
    for (const [i, p] of people.entries()) await shot(p, "icon-debug-" + i);
    throw e;
  } finally {
    for (const p of people) await p.context().close();
  }
};
