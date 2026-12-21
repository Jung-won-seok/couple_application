const assert = require("node:assert/strict");
const stub = require("./map-sdk.cjs");
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const button = (p, name) =>
  p.getByRole("button", { name, exact: typeof name === "string" }).first();
const tap = (p, name) => button(p, name).click();
const map = (p) => p.locator("[data-map-fixture]:visible").last();
const move = (p, lat, lng, z) =>
  map(p).evaluate((el, args) => el.moveMap(...args), [lat, lng, z]);
const camera = (p) => map(p).getAttribute("data-camera");
async function enter(p, ru) {
  await p.route("https://oapi.map.naver.com/**", (route) =>
    route.fulfill({
      contentType: "application/javascript",
      body: "(" + stub.toString() + ")()",
    }),
  );
  await tap(p, ru ? "Карта мест" : "맛집 지도");
  await map(p).waitFor();
  await wait(330);
}
async function verify(p, tab) {
  const page = p.locator('[data-board="' + tab + '"]');
  await page.waitFor();
  assert.equal(
    await page.locator('[data-visit]:not([data-visit="' + tab + '"])').count(),
    0,
  );
  assert.equal(
    await p.getByRole("button", { name: /^(대구|대전|Тэгу|Тэджон)$/ }).count(),
    0,
  );
  const issues = await page.evaluate((root) => {
    const issues = [];
    if (document.documentElement.scrollWidth > innerWidth)
      issues.push("horizontal scroll");
    for (const el of root.querySelectorAll("button")) {
      const b = el.getBoundingClientRect();
      if (
        !b.height ||
        el.closest("[data-map-fixture]") ||
        el.parentElement.scrollWidth > innerWidth
      )
        continue;
      if (
        b.right > innerWidth + 1 ||
        b.left < -1 ||
        b.bottom > innerHeight + 1 ||
        b.height < 43
      )
        issues.push([el.innerText, b.x, b.y, b.width, b.height]);
    }
    return issues;
  });
  assert.deepEqual(issues, []);
}
module.exports = async function maps(qa, shot, webkit = false) {
  let p;
  const [a, b] = qa.users;
  const sql = async (user, text, args) =>
    (await qa.asUser(user, (tx) => tx.query(text, args))).rows;
  async function add(
    user,
    name,
    lat,
    lng,
    visited = false,
    revisit = false,
    category = "카페",
  ) {
    return (
      await sql(
        user,
        "insert into places(couple_id,name,lat,lng,visited_on,revisit,category,address) values($1,$2,$3,$4,$5,$6,$7,'가상로') returning *",
        [
          qa.room,
          name,
          lat,
          lng,
          visited ? "2026-01-03" : null,
          revisit,
          category,
        ],
      )
    )[0];
  }
  try {
    if (!webkit) {
      p = await qa.open("wonseok", { width: 375, height: 812, dpr: 1 });
      await enter(p, false);
      await p.getByText(/함께 가고 싶은 곳에 첫 핀/).waitFor();
      assert.equal(await p.locator("[data-visit]").count(), 0);
      await p.context().close();
    }
    const wish = await add(a, "달빛 정원", 37.53, 127.01);
    await add(b, "봄날 식당", 37.557, 126.984, false, false, "맛집");
    await add(a, "푸른 찻집", 37.51, 127.036);
    await add(b, "산책길", null, null);
    await add(b, "바다 다방", 35.17, 129.13, true, true);
    await add(a, "별빛 공방", 35.148, 129.16, true, false, "기타");
    await add(b, "파도 식당", 35.185, 129.105, true, false, "맛집");
    for (const [width, height] of [
      [375, 812],
      [390, 844],
      [430, 932],
    ]) {
      for (const ru of [false, true]) {
        p = await qa.open(ru ? "yana" : "wonseok", {
          width,
          height,
          tab: "date",
          dpr: 1,
        });
        await enter(p, ru);
        await verify(p, "wish");
        assert.ok(await p.locator('[data-visit="wish"]').count());
        const prefix =
          (webkit ? "webkit-" : "chrome-") + (ru ? "ru-" : "ko-") + width;
        if (width === 390) {
          await shot(p, prefix + "-wish");
          await move(p, 37.53, 127.01, 16);
          await wait(200);
          await tap(p, /달빛 정원/);
          await tap(p, ru ? "Уже были" : "다녀왔어요");
          await p.locator("dialog input[name=visited]").waitFor();
          assert.equal(
            await p.evaluate(
              () => document.documentElement.scrollWidth > innerWidth,
            ),
            false,
          );
          await shot(p, prefix + "-form");
          await tap(p.locator("dialog[open]").last(), ru ? "Закрыть" : "닫기");
          await tap(p.locator("dialog[open]").last(), ru ? "Закрыть" : "닫기");
        }
        await tap(p, ru ? /Уже были/ : /다녀온 곳/);
        await wait(300);
        await verify(p, "visited");
        assert.ok(await p.locator('[data-visit="visited"]').count());
        if (width === 390) await shot(p, prefix + "-visited");
        await tap(p, ru ? "Фильтры" : "필터");
        if (width === 390) await shot(p, prefix + "-filter");
        await tap(p, ru ? /Хотим вернуться/ : /또 가고 싶은 곳/);
        await tap(p, ru ? /Показать 1/ : /1곳 보기/);
        await wait(250);
        assert.equal(await p.locator('[data-visit="visited"]').count(), 1);
        await tap(p, ru ? "Метка" : "핀 추가");
        await button(p, ru ? "Выбрать эту точку" : "이 위치로 선택").waitFor();
        await map(p).waitFor();
        if (width === 390) await shot(p, prefix + "-picker");
        await tap(p, ru ? "Выбрать эту точку" : "이 위치로 선택");
        assert.equal(
          await p
            .locator("dialog select")
            .filter({ has: p.locator('option[value="다녀왔어요"]') })
            .inputValue(),
          "다녀왔어요",
        );
        await p.context().close();
        console.log("maps layout", prefix);
      }
    }
    if (webkit) return;
    const path = qa.room + "/" + a.id + "/";
    for (const [filename, mime] of [
      ["mock.jpg", "image/jpeg"],
      ["clip.mp4", "video/mp4"],
    ]) {
      await sql(
        a,
        "insert into storage.objects(bucket_id,name) values('saitnal-media',$1)",
        [path + filename],
      );
      await sql(
        a,
        "insert into media(couple_id,path,mime,day,caption) values ($1,$2,$3,'2026-01-10',$4)",
        [qa.room, path + filename, mime, filename],
      );
    }
    p = await qa.open("wonseok", { width: 390, height: 844, dpr: 1 });
    const other = await qa.open("yana", { width: 375, height: 812, dpr: 1 });
    await enter(p, false);
    await enter(other, true);
    await p.evaluate(() =>
      Object.defineProperty(navigator, "geolocation", {
        configurable: true,
        value: {
          getCurrentPosition(_, fail) {
            fail({ code: 1 });
          },
        },
      }),
    );
    await tap(p, "현재 위치로 이동");
    await p
      .getByText(/위치 권한이 꺼져/)
      .first()
      .waitFor();
    await move(p, 37.53, 127.01, 16);
    await wait(300);
    await tap(p, /이 화면에서 보기 · 1/);
    await p.getByText("달빛 정원", { exact: true }).first().waitFor();
    assert.equal(await p.getByText("산책길", { exact: true }).count(), 0);
    await tap(p, "지도");
    await tap(p, /다녀온 곳/);
    await move(p, 35.17, 129.13, 15);
    await tap(p, /가고 싶은 곳/);
    await wait(350);
    assert.equal(await camera(p), "37.53,127.01,16");
    await tap(p, /달빛 정원/);
    await button(p, "다녀왔어요").waitFor();
    await shot(p, "detail");
    await tap(p, "다녀왔어요");
    await p.locator("dialog input[name=visited]").fill("2026-01-10");
    await tap(p, /또 가고 싶어요/);
    await p.locator('select[name="plan"]').selectOption({ index: 1 });
    await p
      .locator("dialog summary")
      .filter({ hasText: "사진·영상 연결" })
      .click();
    await tap(p, /mock.jpg 선택/);
    await tap(p, /clip.mp4 선택/);
    await p
      .locator("dialog summary")
      .filter({ hasText: "사진·영상 연결" })
      .click();
    await tap(p, "5점");
    await p.locator("dialog textarea[name=body]").fill("다음에는 테라스에서!");
    await shot(p, "visit");
    await p.route(
      "**/rpc/record_place_visit",
      (r) =>
        r.fulfill({ status: 409, json: { code: "40001", message: "stale" } }),
      { times: 1 },
    );
    await tap(p, "방문 기록 저장");
    await p
      .getByText(/다른 기기에서 변경한 기록/)
      .first()
      .waitFor();
    assert.equal(
      (await qa.tables("places")).find((r) => r.id === wish.id).visited_on,
      null,
    );
    await tap(p, "방문 기록 저장");
    await p.getByText("다녀온 곳 지도에 기록했어요.").waitFor();
    await shot(p, "moved");
    assert.equal(await camera(p), "37.53,127.01,16");
    await other.evaluate(() => window.dispatchEvent(new Event("focus")));
    await button(other, /Хотим посетить 3/).waitFor({ timeout: 16000 });
    await other
      .locator('[data-visit="wish"][aria-label*="달빛 정원"]')
      .waitFor({ state: "detached", timeout: 20000 });
    await tap(other, /Уже были/);
    await tap(other, "Список");
    await other
      .getByText(/달빛 정원/)
      .first()
      .waitFor();
    const record = (await qa.tables("places")).find((r) => r.id === wish.id);
    assert.ok(record.revisit && record.visited_on);
    assert.equal((await qa.tables("place_media")).length, 2);
    assert.equal((await qa.tables("place_plan_links")).length, 1);
    assert.equal((await qa.tables("place_reviews"))[0].rating, 5);
    await tap(p, /다녀온 곳/);
    await wait(350);
    assert.equal(await camera(p), "35.17,129.13,15");
    await p.reload();
    await p.locator("nav.tabs").waitFor({ timeout: 15000 });
    await p.locator("nav.tabs button").nth(2).click();
    await enter(p, false);
    assert.equal(await camera(p), "35.17,129.13,15");
    await verify(p, "visited");
    await tap(p, "필터");
    await tap(p, "사진이 있는 장소");
    await tap(p, "1곳 보기");
    await tap(p, "목록");
    await p.getByText("★ 달빛 정원", { exact: true }).first().waitFor();
    await tap(p, "초기화");
    await tap(p, "지도");
    const register = async (tab, name, lat, lng) => {
      await tap(p, "핀 추가");
      const picker = p.locator("dialog[open]").last();
      await picker.locator("[data-map-fixture]").waitFor();
      await picker
        .locator("button:enabled")
        .filter({ hasText: "이 위치로 선택" })
        .waitFor();
      await move(p, lat, lng, 17);
      await wait(200);
      assert.equal(await camera(p), [lat, lng, 17].join(","));
      await tap(p, "이 위치로 선택");
      await picker.locator("input[required]").first().fill(name);
      await tap(p, "저장하기");
      await p.locator("dialog[open] h2").filter({ hasText: name }).waitFor();
      await tap(p.locator("dialog[open]").last(), "닫기");
      const row = (await qa.tables("places")).find((r) => r.name === name);
      assert.equal(!!row.visited_on, tab === "visited");
      assert.equal(Number(row.lat), lat);
      assert.equal(Number(row.lng), lng);
    };
    await register("visited", "제주 해변", 33.42, 126.1);
    await tap(p, /가고 싶은 곳/);
    await register("wish", "서울 공원", 37.51, 127.3);
    await wait(300);
    const before = await camera(p),
      box = await map(p).boundingBox();
    await p.mouse.move(box.x + 65, box.y + box.height / 2);
    await p.mouse.down();
    await wait(680);
    await p.mouse.up();
    await tap(p, "네이버에서 이 핀의 주소 확인");
    await p.getByText(/주소를 찾지 못했어요/).waitFor();
    await tap(p, "취소");
    await wait(240);
    assert.equal(await camera(p), before);
    await tap(p, "목록");
    await p.getByText("산책길", { exact: true }).waitFor();
    await p.getByRole("searchbox").first().fill("서울 공원");
    await tap(p, /다녀온 곳/);
    await tap(p, /가고 싶은 곳/);
    assert.equal(
      await p.getByRole("searchbox").first().inputValue(),
      "서울 공원",
    );
    await p.context().close();
    await other.context().close();
    console.log("visit, independent views, synchronization, reload passed");
    for (const size of [100, 500]) {
      const total = (await qa.tables("places")).length;
      await sql(
        a,
        "insert into places(couple_id,name,lat,lng) select $1,'Spot '||i,37.55+(i%20)*0.002,127.01+(i/20)*0.002 from generate_series($2::integer,$3::integer) i",
        [qa.room, total + 1, size],
      );
      p = await qa.open("wonseok", { width: 375, height: 812, dpr: 1 });
      await enter(p, false);
      await tap(p, "전체 핀");
      await wait(200);
      assert.ok(await p.locator("[data-visit]").count());
      await tap(p, "목록");
      const last = p.getByText("산책길", { exact: true });
      await last.waitFor();
      const count = await p.locator("[data-board] article").count();
      assert.equal(count, size - 5);
      await last.evaluate(
        (el) => (el.closest("article").parentElement.scrollTop = 550),
      );
      await wait(180);
      await tap(p, /다녀온 곳/);
      await tap(p, /가고 싶은 곳/);
      await wait(250);
      assert.ok(
        await last.evaluate(
          (el) => el.closest("article").parentElement.scrollTop >= 540,
        ),
      );
      await p.context().close();
      console.log("maps list restore", size);
    }
  } catch (e) {
    if (p && !p.isClosed()) {
      await shot(p, "maps-failure");
      console.log(
        "map failure",
        qa.errors.slice(0, 4),
        (await p.locator("body").innerText()).slice(-420),
      );
    }
    throw e;
  }
};
