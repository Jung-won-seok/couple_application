const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const wait = (n) => new Promise((r) => setTimeout(r, n));
const tap = (p, name) =>
  p
    .getByRole("button", { name, exact: typeof name === "string" })
    .first()
    .click({ timeout: 4000 });
const sync = async (p) => {
  await p.evaluate(() => window.dispatchEvent(new Event("focus")));
  await wait(720);
};
async function album(qa, p, shot, tab) {
  const b = await require("sharp")({
    create: { width: 640, height: 480, channels: 3, background: "#787aae" },
  })
    .jpeg()
    .toBuffer();
  async function seed(user, n, day) {
    const prefix = qa.room + "/" + user.id + "/" + randomUUID();
    for (let i = 1; i <= n; i++)
      qa.files.set(prefix + i + ".jpg", { buff: b, mime: "image/jpeg" });
    await qa.query(
      "insert into storage.objects(bucket_id,name,owner_id,metadata) select 'saitnal-media',$1 || i::text || '.jpg',$2,$3 from generate_series(1,$4::int) i",
      [
        prefix,
        user.id,
        JSON.stringify({ mimetype: "image/jpeg", size: b.length }),
        n,
      ],
    );
    await qa.asUser(user, (tx) =>
      tx.query(
        "insert into media(couple_id,path,mime,day,created_at) select $1,$2 || i::text || '.jpg','image/jpeg',$3,now()+i*interval '1 second' from generate_series(1,$4::int) i",
        [qa.room, prefix, day, n],
      ),
    );
  }
  const [me, partner] = qa.users;
  await seed(me, 35, "2026-10-01");
  await seed(partner, 1, "2026-10-02");
  await tab(p, 3);
  await sync(p);
  await tap(p, "선택");
  await tap(p, /불러온 내 파일 35개/);
  assert.equal(await p.getByText(/이 조건의 내 파일 전체/).count(), 0);
  await seed(me, 1, "2026-09-30");
  await sync(p);
  await p
    .getByText(/이 조건의 내 파일 전체 선택 \(36개/)
    .waitFor({ timeout: 5000 });
  await seed(me, 1068, "2026-09-29");
  await seed(partner, 2, "2026-09-01");
  await sync(p);
  await p
    .getByText(/이 조건의 내 파일 전체 선택 \(1104개/)
    .waitFor({ timeout: 6000 });
  assert.equal((await qa.tables("media")).length, 1107);
  assert.equal(await p.locator("main h1").innerText(), "35개 선택");
  await shot(p, "05-page");
  await tap(p, /이 조건의 내 파일 전체/);
  assert.equal(await p.locator("main h1").innerText(), "1104개 선택");
  await tap(p, "삭제");
  await p.getByText(/불러오지 않은 파일 1069/).waitFor({ timeout: 3000 });
  await shot(p, "05-all");
  await seed(me, 1, "2026-10-03");
  await sync(p);
  assert.match(await p.locator("dialog h2").innerText(), /1104/);
  await p.locator("dialog").getByRole("button", { name: "취소" }).click();
  await wait(300);
  await tap(p, "취소");
  console.log("05 pages 36/37/1107, 35 -> 1104 frozen");
  await tap(p, /더 보기/);
  const tile = p.locator("[data-media]").nth(63);
  await tile.evaluate((el) => el.scrollIntoView({ block: "center" }));
  await wait(280);
  const position = await tile.boundingBox(),
    id = await tile.getAttribute("data-media");
  await tab(p, 0);
  await tab(p, 3);
  await wait(400);
  const after = await p.locator('[data-media="' + id + '"]').boundingBox();
  assert.ok(
    after && Math.abs(position.y - after.y) < 5,
    JSON.stringify([position.y, after?.y]),
  );
  console.log("17 album 64/72", position.y, after.y);
  await tab(p, 0);
  let calls = 0,
    refuse = true;
  await p.route("**/api/drive", async (r) => {
    const body = r.request().postDataJSON();
    assert.equal(body.action, "read");
    calls++;
    return refuse
      ? r.fulfill({
          status: 507,
          json: { error: "quota", reason: "b", projected: 9000000 },
        })
      : r.fulfill({
          json: {
            url: qa.site + "/mocktest.jpg",
            expiresAt: Date.now() + 110000,
          },
        });
  });
  await p.route("**/mocktest.jpg", (r) =>
    r.fulfill({ contentType: "image/jpeg", body: b }),
  );
  const key = randomUUID(),
    raw = qa.room + "/" + partner.id + "/drive/" + key,
    item = {
      id: key,
      couple_id: qa.room,
      author_id: partner.id,
      mime: "image/jpeg",
      path: raw + ".jpg",
      file_size: b.length,
      thumbnail_path: raw + ".thumb.jpg",
    };
  const action = async (name, input) =>
    (
      await qa.query("select public.drive_assets($1,$2::jsonb) result", [
        name,
        JSON.stringify(input),
      ])
    )[0].result;
  await action("connect", { owner: me.id });
  await action("consent", { owner: partner.id });
  const spec = {
    owner: partner.id,
    id: key,
    mime: item.mime,
    size: b.length,
    provider: "google-drive",
  };
  await action("begin", spec);
  await action("uploaded", spec);
  await action("verify", {
    ...spec,
    hash: "a".repeat(64),
    driveId: "synthetic-" + key,
  });
  await qa.asUser(partner, (tx) =>
    tx.query(
      "insert into media(id,couple_id,path,mime,day,thumbnail_path,file_size,caption) values($1,$2,$3,$4,'2026-12-17',$5,$6,$7)",
      [
        key,
        qa.room,
        item.path,
        item.mime,
        null,
        b.length,
        "Облака ".repeat(22),
      ],
    ),
  );
  const job = await action("claim", {});
  assert.equal(job.job, "poster");
  await action("complete", {
    ...job,
    file: {
      key: "v1/" + key + "/" + job.token + ".jpg",
      hash: "b".repeat(64),
      bytes: b.length,
      receipt: ["poster", key, 1, "720p-v1", job.token].join(":"),
    },
  });
  const stage = await action("claim", {});
  assert.equal(stage.job, "stage");
  await action("complete", stage);
  await p.reload();
  await p.locator("nav.tabs").waitFor();
  await tab(p, 3);
  await sync(p);
  const card = p.locator('[data-media="' + key + '"]');
  await card.getByText("지금은 볼 수 없어요").waitFor({ timeout: 6000 });
  const before = calls;
  await card.click();
  await wait(350);
  await shot(p, "10-paused");
  refuse = false;
  await tap(p.locator("dialog[open]"), "다시 시도");
  await wait(680);
  await shot(p, "10-detail");
  await tap(p.locator("dialog[open]"), "닫기");
  await wait(450);
  assert.equal(
    await card
      .locator("img")
      .evaluate((img) => img.complete && img.naturalWidth > 0),
    true,
  );
  assert.equal(calls - before, 2);
  console.log("10 one detail + one thumbnail recovery");
  await shot(p, "10-restored");
}
async function transfer(qa, p, shot, tab) {
  await tab(p, 3);
  const initial = (await qa.tables("media")).length;
  const b = await require("sharp")({
    create: { width: 450, height: 360, channels: 3, background: "#9cc9e8" },
  })
    .jpeg()
    .toBuffer();
  const begin = async () => {
    await tap(p, "사진·영상 추가");
    await p
      .locator("input[type=file]")
      .first()
      .setInputFiles({ name: "sample.jpg", mimeType: "image/jpeg", buffer: b });
    await tap(p, "1개 앨범에 저장");
  };
  qa.failures.delayUpload = 1650;
  await begin();
  await wait(230);
  await tap(p.locator("dialog[open]").last(), "닫기");
  await shot(p, "06-continue");
  await tap(p, "계속 올리기");
  await wait(200);
  await p.goBack();
  await wait(220);
  await tap(p, "계속 올리기");
  await p
    .locator("dialog[open]")
    .first()
    .waitFor({ state: "hidden", timeout: 8000 });
  assert.equal((await qa.tables("media")).length, initial + 1);
  await wait(360);
  await begin();
  await wait(250);
  await tap(p.locator("dialog[open]").last(), "닫기");
  await tap(p, "업로드 중단");
  await wait(1900);
  assert.equal((await qa.tables("media")).length, initial + 1);
  console.log("06 confirmed stop, two continues");
  qa.failures.delayUpload = 0;
  qa.failures.upload = 1;
  await begin();
  await p.getByText(/실패한 1개 다시 시도/).waitFor({ timeout: 4000 });
  await shot(p, "25-retry");
  await tap(p, /실패한 1개 다시 시도/);
  await p
    .locator("dialog[open]")
    .first()
    .waitFor({ state: "hidden", timeout: 6000 });
  assert.equal((await qa.tables("media")).length, initial + 2);
  console.log("25 failed once then saved once");
}
async function pair(qa, ko, ru, shot, tab) {
  await tab(ko, 4);
  await tap(ko, /커플 게임/);
  await tap(ko, "질문 목록");
  await tap(ko.locator("dialog"), /^27 ·/);
  await wait(350);
  await tap(ko, "이 질문 함께 풀기");
  await wait(500);
  const num = (await qa.tables("quiz_invites"))[0].question;
  const send = async (p) => {
    const form = p.locator(".question-card form");
    if (await form.locator("textarea").count())
      await form.locator("textarea").fill("☀ hello");
    else await form.locator("label.option").first().click();
    await form.locator("button.primary").click();
    if (await form.locator("input[name=prediction]").count()) {
      await form.locator("label.option").last().click();
      await form.locator("button.primary").click();
    }
    await form.waitFor({ state: "hidden", timeout: 5000 });
  };
  await send(ko);
  await ko.getByRole("button", { name: /1\s*기다리는 중/ }).waitFor();
  assert.equal(await ko.locator(".question-card .answer").count(), 1);
  await tab(ru, 4);
  await sync(ru);
  await ru.setViewportSize({ width: 375, height: 812 });
  await tap(ru, /Ответить вместе/);
  assert.match(await ru.locator(".question-card").innerText(), /#27/);
  await send(ru);
  const answers = await qa.tables("answers");
  assert.equal(answers.length, 2);
  assert.ok(answers.every((a) => a.question === num));
  await sync(ko);
  for (const page of [ko, ru])
    assert.equal(await page.locator(".question-card .answer").count(), 2);
  const visibleNext = async () => {
    const box = await ru
      .getByRole("button", { name: /Следующий вопрос/ })
      .boundingBox();
    const nav = await ru.locator("nav.tabs").boundingBox();
    assert.ok(
      box.y > 0 && box.y + box.height <= nav.y,
      JSON.stringify({ box, nav }),
    );
  };
  await visibleNext();
  await wait(3400);
  await visibleNext();
  await shot(ru, "27-joined");
  for (const page of [ko, ru]) {
    const russian = page === ru;
    await tap(page, russian ? /Следующий вопрос/ : /다음 질문/);
    await page.locator(".question-card form").waitFor();
    await tap(page, russian ? /1\s*История/ : /1\s*함께한 기록/);
    await page
      .getByText(russian ? "Наши ответы · 1" : "함께 답한 질문 1개", {
        exact: true,
      })
      .waitFor();
    assert.equal(
      await page.getByText(/우리의 게임 통계|Наша статистика/).count(),
      0,
    );
    for (const width of [375, 390, 393, 402, 430, 440]) {
      await page.setViewportSize({ width, height: 812 });
      assert.ok(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      );
    }
    await tap(page, russian ? /Угадай мой выбор/ : /내 마음 맞혀 봐/);
    await page.locator("dialog[open] .answer").nth(1).waitFor();
    await tap(page, russian ? "Назад" : "돌아가기");
    await page.setViewportSize({ width: 375, height: 812 });
  }
  console.log("27,28 two sessions joined", num);
  await tab(ko, 0);
  await tab(ko, 4);
  await tap(ko, /공동 목표/);
  await tap(ko, "목표 만들기");
  for (const [key, val] of Object.entries({
    title: "여행".repeat(45),
    target: "1000",
    unit: "km",
  }))
    await ko.locator("input[name=" + key + "]").fill(val);
  await ko.locator("dialog button.primary").click();
  await wait(400);
  await tap(ko, "진행 기록 추가");
  await ko.locator("input[name=amount]").fill("995");
  await ko.locator("dialog button.primary").click();
  await ko.getByText("99.5%").waitFor({ timeout: 4000 });
  await shot(ko, "13-goal");
  console.log("13 995/1000");
}
module.exports = { pair, album, transfer };
