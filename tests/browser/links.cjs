const assert = require("node:assert/strict");
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const tap = (p, name) =>
  p
    .getByRole("button", { name, exact: typeof name === "string" })
    .first()
    .click();
module.exports = async function placeLinks(qa, capture, navigate) {
  let p;
  const shot = (name) => capture(p, name),
    tab = (i) => navigate(p, i);
  const n = (await qa.tables("plans")).length;
  const [a] = qa.users;
  const cafe = (
    await qa.asUser(a, (tx) =>
      tx.query(
        "insert into places(couple_id,name,category,address,lat,lng) values($1,'겨울 카페','카페','가상로',36.35042,127.38455) returning id",
        [qa.room],
      ),
    )
  ).rows[0];
  const asMe = (q, v) => qa.asUser(a, (tx) => tx.query(q, v));
  const testKey =
    qa.room + "/" + a.id + "/" + require("node:crypto").randomUUID() + ".jpg";
  const bts = await require("sharp")({
    create: { width: 520, height: 310, channels: 3, background: "#bdadfe" },
  })
    .jpeg()
    .toBuffer();
  await asMe(
    "insert into storage.objects(bucket_id,name,owner_id,metadata) values('saitnal-media',$1,$2,$3)",
    [
      testKey,
      a.id,
      JSON.stringify({ mimetype: "image/jpeg", size: bts.length }),
    ],
  );
  qa.files.set(testKey, { buff: bts, mime: "image/jpeg" });
  const item = (
    await asMe(
      "insert into media(couple_id,path,mime,day,plan_id,caption) values($1,$2,'image/jpeg','2026-12-13',$3,$4) returning id",
      [qa.room, testKey, qa.datePlan, "Облака ".repeat(23).slice(0, 160)],
    )
  ).rows[0];
  const attach = async () => {
    await asMe(
      "insert into place_media(couple_id,place_id,media_id) values($1,$2,$3)",
      [qa.room, cafe.id, item.id],
    );
    await asMe("select set_place_cover($1,$2,null)", [cafe.id, item.id]);
  };
  await attach();
  await asMe("update couples set cover_path=$1", [testKey]);
  await asMe(
    "insert into plans(couple_id,kind,title,category,start_day,end_day) values($1,'date','코코아','카페',current_date+9,current_date+9)",
    [qa.room],
  );
  for (const [width, height] of [
    [375, 812],
    [390, 844],
    [430, 932],
  ]) {
    p = await qa.open("yana", { width, height, dpr: 1, tab: "date" });
    p.setDefaultTimeout(3800);
    await wait(280);
    await tap(p, "Мечты");
    await tap(p, "Поездки");
    await shot("20-dreams" + width);
    await tap(p, "Планы");
    await p.getByText("코코아", { exact: true }).first().waitFor();
    console.log("plans independent", width);
    await tap(p, "Карта мест");
    await wait(550);
    const home = p.getByRole("button", { name: "Наши дома" });
    const h = await home.boundingBox();
    assert.equal(await home.innerText(), "Дома");
    assert.ok(h.x >= 0 && h.x + h.width <= width && h.height >= 44);
    await shot("22-map" + width);
    await tab(3);
    await p.locator("[data-media]").first().click();
    await wait(370);
    await tap(p, "Читать дальше");
    await wait(260);
    const measure = await p
      .locator("dialog p[data-expanded=true]")
      .evaluate((el) => [
        el.textContent.length,
        el.clientHeight,
        el.scrollHeight,
        el.scrollWidth,
        el.clientWidth,
      ]);
    console.log("caption", width, measure);
    await shot("26-expanded" + width);
    assert.equal(measure[0], 160);
    assert.equal(measure[1], measure[2]);
    assert.equal(measure[3], measure[4]);
    await tap(p, "Свернуть");
    await p.context().close();
  }
  p = await qa.open("wonseok", {
    width: 375,
    height: 812,
    dpr: 1,
    tab: "album",
  });
  p.setDefaultTimeout(3800);
  await p.locator("[data-media]").first().click();
  await wait(400);
  await shot("05-cover");
  await p.locator("dialog").getByText("프로필 사용 중").waitFor();
  await tap(p.locator("dialog"), "닫기");
  await wait(420);
  await tab(2);
  await tap(p, "맛집 지도");
  await wait(520);
  await tap(p, "목록");
  await wait(340);
  const sheet = () => p.locator("dialog[open]").last();
  await tap(p, /겨울 카페/);
  await wait(440);
  await tap(sheet(), "이 장소에서만 빼기");
  await wait(330);
  await tap(sheet(), "이 장소에서만 빼기");
  await wait(640);
  const tally = async () =>
    Promise.all(
      ["plans", "places", "media", "place_media"].map(
        async (t) => (await qa.tables(t)).length,
      ),
    );
  console.log("unlink", await tally());
  assert.deepEqual(await tally(), [n + 1, 1, 1, 0]);
  await attach();
  await asMe("update couples set cover_path=null", []);
  await p.reload();
  await p.locator("nav.tabs").waitFor();
  await tab(3);
  await p.locator("[data-media]").first().click();
  await wait(330);
  await tap(sheet(), "삭제");
  await shot("05-linked");
  await tap(sheet(), "삭제하기");
  await wait(850);
  console.log("delete", await tally());
  assert.deepEqual(await tally(), [n + 1, 1, 0, 0]);

  await p.context().close();
};
