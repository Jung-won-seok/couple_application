const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const sharp = require("sharp");

const sizes = [
  [375, 812],
  [390, 844],
  [430, 932],
];
const tap = (root, name) =>
  root.getByRole("button", { name, exact: true }).click();
const sheet = (p) => p.locator("dialog[open]").last();
const refresh = (p) =>
  p.evaluate(() => window.dispatchEvent(new Event("focus")));
const sortMenu = (p) => p.locator("main select[aria-label]").first();
const tiles = (p) => p.locator("main [data-media]");
const chipMenu = (p) => p.locator("main .chips.scroll");
const waitFirst = (p, caption) =>
  p.waitForFunction(
    (caption) =>
      document
        .querySelector("main [data-media]")
        ?.getAttribute("aria-label")
        ?.startsWith(caption + " "),
    caption,
    { timeout: 9000 },
  );

async function fits(p, select) {
  const sizes = await select.evaluate((el) => {
    const rect = el.getBoundingClientRect(),
      style = getComputedStyle(el);
    const ctx = document.createElement("canvas").getContext("2d");
    ctx.font = style.fontWeight + " " + style.fontSize + " " + style.fontFamily;
    const maxText = Math.max(
      ...Array.from(el.options, (o) => ctx.measureText(o.text).width),
    );
    return [
      document.documentElement.scrollWidth <= innerWidth,
      rect.left >= 0 && rect.right <= innerWidth + 1,
      rect.width -
        parseFloat(style.paddingLeft) -
        parseFloat(style.paddingRight),
      maxText,
    ];
  });
  assert.ok(
    sizes[0] && sizes[1] && sizes[2] + 1 >= sizes[3],
    JSON.stringify(sizes),
  );
}

async function checkPlans(qa, people, categories, capture, tab) {
  const [ko, ru] = people;
  const [user] = qa.users;
  for (const category of categories) {
    await qa.asUser(user, (tx) =>
      tx.query(
        "insert into plans(couple_id,kind,title,category,start_day,end_day) values " +
          "($1,'date','Plan '||$2,$2,current_date+2,current_date+2),($1,'date','Wish '||$2,$2,null,null)",
        [qa.room, category],
      ),
    );
  }
  for (const p of people) {
    const russian = p === ru;
    const close = russian ? "Закрыть" : "닫기";
    const add = russian ? "Добавить" : "일정 추가";
    await refresh(p);
    for (const [width, height] of sizes) {
      await p.setViewportSize({ width, height });
      await tap(p.locator("main .page-head"), add);
      const field = sheet(p).locator("select").last();
      await field.locator("option").nth(14).waitFor({ state: "attached" });
      assert.deepEqual(
        await field
          .locator("option")
          .evaluateAll((opts) => opts.map((o) => o.value)),
        categories,
      );
      assert.equal(await field.inputValue(), "데이트");
      assert.equal(
        await field.locator("option").first().textContent(),
        russian ? "Свидание" : "데이트",
      );
      await fits(p, field);
      await field.selectOption("전시·공연");
      await capture(p, "categories-" + (russian ? "ru" : "ko") + width);
      p.once("dialog", (d) => d.accept());
      await tap(sheet(p), close);
      await p.locator("dialog[open]").waitFor({ state: "hidden" });
    }
    await tab(p, 2);
    const fast = p.locator("main select[aria-label]");
    for (const bucket of [false, true]) {
      if (bucket)
        await tap(p.locator("main"), russian ? "Мечты" : "버킷리스트");
      const menu = chipMenu(p);
      const cards = p
        .locator("main .plan-main")
        .filter({ hasText: /Plan |Wish / });
      await cards.nth(14).waitFor();
      assert.equal(await menu.locator("button").count(), 16);
      for (const [i, cat] of categories.entries()) {
        await fast.selectOption(cat);
        assert.equal(await cards.count(), 1);
        assert.equal(
          await cards.locator("strong").textContent(),
          (bucket ? "Wish " : "Plan ") + cat,
        );
        assert.equal(
          await menu
            .locator("button")
            .nth(i + 1)
            .getAttribute("aria-pressed"),
          "true",
        );
      }
      const last = await menu.locator("button").last().boundingBox();
      const box = await menu.boundingBox();
      assert.ok(
        last.x >= box.x && last.x + last.width <= box.x + box.width + 1,
      );
      await capture(
        p,
        "categories-last-" + (russian ? "ru" : "ko") + Number(bucket),
      );
      await tap(
        p.locator("main"),
        bucket
          ? russian
            ? "Новая мечта"
            : "버킷 추가"
          : russian
            ? "Добавить"
            : "데이트 추가",
      );
      assert.equal(
        await sheet(p).locator("select").last().inputValue(),
        "기타",
      );
      await tap(sheet(p), close);
      await fast.selectOption("전체");
      assert.equal(await cards.count(), 15);
    }
    await tab(p, 1);
  }
  await tap(ko.locator("main .page-head"), "일정 추가");
  await sheet(ko).locator("input[name=title]").fill("A day together");
  await tap(sheet(ko), "일정 저장");
  await ko.locator("dialog .detail-tags").waitFor();
  assert.equal(await sheet(ko).locator(".detail-tags .mini-pill").count(), 0);
  await tap(sheet(ko), "수정");
  const cat = sheet(ko).locator("select").first();
  assert.equal(await cat.inputValue(), "데이트");
  await cat.selectOption("집 데이트");
  await tap(sheet(ko), "일정 저장");
  await sheet(ko).getByText("집 데이트", { exact: true }).waitFor();
  await tap(sheet(ko), "닫기");
  await ru.reload();
  await ru.locator("nav.tabs").waitFor();
  await tab(ru, 1);
  await ru
    .locator("main .list-row")
    .filter({ hasText: "A day together" })
    .click();
  await sheet(ru).getByText("Свидание дома", { exact: true }).waitFor();
  await tap(sheet(ru), "Закрыть");
  // Rotate every category through the editor. The title retains the original
  // category, making it possible to detect a stale filter on the other device.
  await tab(ko, 2);
  for (const [i, cat] of categories.entries()) {
    await ko
      .locator("main .plan-main")
      .getByText("Plan " + cat, { exact: true })
      .click();
    await tap(sheet(ko), "수정");
    const choice = sheet(ko).locator("select").first();
    assert.equal(await choice.inputValue(), cat);
    await choice.selectOption(categories[(i + 1) % categories.length]);
    await tap(sheet(ko), "일정 저장");
    await sheet(ko).locator(".detail-tags").waitFor();
    await tap(sheet(ko), "닫기");
    await ko.locator("dialog[open]").waitFor({ state: "hidden" });
  }
  for (const p of people) {
    await p.reload();
    await p.locator("nav.tabs").waitFor();
    await tab(p, 2);
    const picker = p.locator("main select[aria-label]");
    for (const [i, cat] of categories.entries()) {
      await picker.selectOption(cat);
      const row = p.locator("main .plan-main").filter({ hasText: "Plan " });
      assert.equal(
        await row.locator("strong").textContent(),
        "Plan " + categories.at(i - 1),
      );
      const label = await picker.locator("option:checked").textContent();
      assert.equal(
        (await row.locator("small").textContent()).split(" · ")[0],
        label,
      );
    }
  }
  console.log(
    "15 plan edits and filters, buckets, calendar create and both languages after reload passed",
  );
}

module.exports = async function calendarAlbum(qa, capture, tab) {
  const { categories } = await import("../../lib/model.ts");
  const people = [];
  try {
    for (const who of ["wonseok", "yana"]) {
      people.push(
        await qa.open(who, {
          width: 375,
          height: 812,
          tab: "calendar",
          dpr: 1,
          timezoneId: who === "yana" ? "America/Los_Angeles" : "Asia/Seoul",
        }),
      );
    }
    await checkPlans(qa, people, categories, capture, tab);
    await checkAlbum(qa, people, capture, tab);
  } catch (error) {
    for (const [i, p] of people.entries())
      await capture(p, "calendar-debug-" + i);
    throw error;
  } finally {
    for (const p of people) await p.context().close();
  }
};

async function checkAlbum(qa, people, capture, tab) {
  const [ko, ru] = people;
  const owner = qa.users[0];
  const write = async (sql, args) =>
    (await qa.asUser(owner, (tx) => tx.query(sql, args))).rows;
  const [old, recent] = await write(
    "insert into plans(couple_id,kind,title,start_day,end_day) values" +
      "($1,'date','First','2026-11-23','2026-11-23'),($1,'date','Trip','2026-12-12','2026-12-14') returning id",
    [qa.room],
  );
  const bytes = await sharp({
    create: { width: 250, height: 200, channels: 3, background: "#92b9dd" },
  })
    .jpeg()
    .toBuffer();
  async function seed(caption, planId, day, registered) {
    const path = qa.room + "/" + owner.id + "/" + randomUUID() + ".jpg";
    await write(
      "insert into storage.objects(bucket_id,name,owner_id,metadata) values('saitnal-media',$1,$2,$3)",
      [
        path,
        owner.id,
        JSON.stringify({ mimetype: "image/jpeg", size: bytes.length }),
      ],
    );
    qa.files.set(path, { buff: bytes, mime: "image/jpeg" });
    const [item] = await write(
      "insert into media(couple_id,path,mime,day,plan_id,caption,created_at) values($1,$2,'image/jpeg',$3,$4,$5,$6) returning id",
      [qa.room, path, day, planId, caption, registered + "T00:00:00Z"],
    );
    return item.id;
  }
  await seed("November", old.id, "2026-12-18", "2026-12-18");
  const middle = await seed("Middle", null, "2026-12-05", "2026-12-05");
  await seed("December", recent.id, "2026-12-13", "2026-12-13");
  for (const p of people) {
    const russian = p === ru;
    await tab(p, 3);
    await refresh(p);
    await waitFirst(p, "December");
    const order = sortMenu(p);
    const all = p
      .getByRole("group", { name: russian ? "Фильтры альбома" : "앨범 분류" })
      .getByRole("button", { name: russian ? "Все" : "전체", exact: true });
    for (const [width, height] of sizes) {
      await p.setViewportSize({ width, height });
      assert.equal(await order.inputValue(), "최신순");
      assert.equal(
        await order.locator("option:checked").textContent(),
        russian ? "Сначала новые свидания" : "최근 데이트순",
      );
      await fits(p, order);
      await capture(p, "timeline-" + (russian ? "ru" : "ko") + width);
      await order.selectOption("오래된 순");
      await waitFirst(p, "November");
      await order.selectOption("등록순");
      await waitFirst(p, "November");
      assert.equal(
        (await tiles(p).nth(1).getAttribute("aria-label")).split(" ")[0],
        "December",
      );
      await all.click();
      await waitFirst(p, "December");
    }
    assert.deepEqual(
      await tiles(p).evaluateAll((els) =>
        els.map((e) => e.getAttribute("aria-label").split(" ")[0]),
      ),
      ["December", "Middle", "November"],
    );
    const headers = await p.locator("main section h2").allTextContents();
    assert.equal(headers.length, 3);
    assert.match(headers[0], russian ? /12 декабря/ : /12월 12일/);
    assert.match(headers[2], russian ? /23 ноября/ : /11월 23일/);
    await order.selectOption("등록순");
    await tap(p.locator("main"), russian ? "Фото" : "사진");
    assert.equal(await order.inputValue(), "최신순");
    await waitFirst(p, "November");
    await order.selectOption("오래된 순");
    await tap(p.locator("main"), russian ? "Видео" : "동영상");
    assert.equal(await order.inputValue(), "최신순");
    await all.click();
    await waitFirst(p, "December");
  }
  console.log(
    "Seoul date headings, manual orders and All reset passed at 375/390/430 ko + ru",
  );
  await tiles(ko).first().click();
  await sheet(ko)
    .getByText(/12월 13일/)
    .waitFor();
  await tap(sheet(ko), "다음 추억");
  await sheet(ko).getByText("Middle", { exact: true }).waitFor();
  await tap(sheet(ko), "다음 추억");
  await sheet(ko).getByText("November", { exact: true }).waitFor();
  await sheet(ko)
    .getByText(/12월 18일/)
    .waitFor();

  // The media array is unchanged when only the associated plan moves.
  await write(
    "update plans set start_day='2026-12-16',end_day='2026-12-16' where id=$1",
    [old.id],
  );
  for (const p of people) {
    await refresh(p);
    await waitFirst(p, "November");
  }
  await sheet(ko).getByText("1 / 3", { exact: true }).waitFor();
  await tap(sheet(ko), "다음 추억");
  await sheet(ko).getByText("December", { exact: true }).waitFor();
  await tap(sheet(ko), "이전 추억");
  await write(
    "update plans set start_day='2026-11-23',end_day='2026-11-23' where id=$1",
    [old.id],
  );
  for (const p of people) {
    await refresh(p);
    await waitFirst(p, "December");
  }
  for (const planId of ["", old.id]) {
    await tap(sheet(ko), "정보 수정");
    await sheet(ko).locator("select[name=plan]").selectOption(planId);
    await tap(sheet(ko), "변경사항 저장");
    await ko.locator("select[name=plan]").waitFor({ state: "detached" });
    await refresh(ru);
    for (const p of people)
      await waitFirst(p, planId ? "December" : "November");
  }
  await tap(sheet(ko), "닫기");
  console.log(
    "detail date, live paging, date edit, unlink and reconnect in both sessions passed",
  );

  const [place] = await write(
    "insert into places(couple_id,name) values($1,'Gallery') returning id",
    [qa.room],
  );
  await write(
    "insert into place_media(couple_id,place_id,media_id) values($1,$2,$3)",
    [qa.room, place.id, middle],
  );
  for (const planId of [recent.id, old.id]) {
    await write(
      "insert into place_plan_links(couple_id,place_id,plan_id) values($1,$2,$3)",
      [qa.room, place.id, planId],
    );
    // A single visit absorbs Middle into the trip. Neither of two visits spans
    // December 5, so the original three headings must return without duplicates.
    for (const p of people) {
      await refresh(p);
      await p.waitForFunction(
        (n) => document.querySelectorAll("main section h2").length === n,
        planId === recent.id ? 2 : 3,
        { timeout: 9000 },
      );
      assert.equal(await tiles(p).count(), 3);
      assert.equal(
        await p.locator('main [data-media][aria-label^="Middle "]').count(),
        1,
      );
    }
  }
  console.log("single and ambiguous place links in both sessions passed");

  for (let i = 0; i < 40; i++)
    await seed("Extra" + i, null, "2026-12-01", "2026-12-01");
  await refresh(ko);
  await tiles(ko).nth(35).waitFor();
  assert.equal(await tiles(ko).count(), 36);
  const upload = async (caption) => {
    await tap(ko, "사진·영상 추가");
    await sheet(ko).locator("input[type=file]").first().setInputFiles({
      name: "album.jpg",
      mimeType: "image/jpeg",
      buffer: bytes,
    });
    await sheet(ko).locator("select[name=plan]").selectOption(old.id);
    await sheet(ko).locator("input[type=date]").fill("2026-12-18");
    await sheet(ko).locator("input[name=caption]").fill(caption);
    await tap(sheet(ko), "1개 앨범에 저장");
    await ko
      .locator(".toast")
      .filter({ hasText: /앨범에 저장/ })
      .waitFor();
  };
  await upload("Late");
  await waitFirst(ko, "December");
  assert.equal(await sortMenu(ko).inputValue(), "최신순");
  assert.equal(await tiles(ko).count(), 36);
  await ko.getByRole("button", { name: /더 보기/ }).click();
  await tiles(ko).nth(43).waitFor();
  assert.equal(
    new Set(
      await tiles(ko).evaluateAll((els) => els.map((el) => el.dataset.media)),
    ).size,
    44,
  );
  const late = ko.locator('[data-media][aria-label^="Late "]');
  await late.scrollIntoViewIfNeeded();
  const before = await late.boundingBox();
  await late.click();
  await sheet(ko).getByText("Late", { exact: true }).waitFor();
  await ko.goBack();
  await ko.locator("dialog[open]").waitFor({ state: "hidden" });
  assert.equal(await tiles(ko).count(), 44);
  assert.ok(Math.abs((await late.boundingBox()).y - before.y) < 6);
  await sortMenu(ko).selectOption("등록순");
  await upload("Last");
  assert.equal(await sortMenu(ko).inputValue(), "등록순");
  await waitFirst(ko, "Last");
  await tiles(ko).first().click();
  await sheet(ko).getByText("Last", { exact: true }).waitFor();
  await tap(sheet(ko), "닫기");
  assert.equal(await sortMenu(ko).inputValue(), "등록순");
  await waitFirst(ko, "Last");
  await ko.reload();
  await ko.locator("nav.tabs").waitFor();
  await waitFirst(ko, "December");
  assert.equal(await sortMenu(ko).inputValue(), "최신순");
  console.log(
    "older uploads, toast, 36+ pagination, back/scroll, manual upload order and reload passed",
  );
}
