const { createQA } = require("./fixture.cjs");
const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const { once } = require("node:events");
const { setTimeout: wait } = require("node:timers/promises");
const port = 3987,
  apiPort = 54610;
assert.equal(
  process.env.NEXT_PUBLIC_SUPABASE_URL,
  "http://127.0.0.1:" + apiPort,
);
const tap = (p, name) =>
  p
    .getByRole("button", { name, exact: typeof name === "string" })
    .first()
    .click();
const loaded = (p) => p.locator(".question-card h2").waitFor();
const enter = async (p) => {
  await p.locator("nav.tabs button").nth(4).click();
  await tap(p, /커플 게임|Игры для двоих/);
  await loaded(p);
};
async function pair(webkit) {
  const qa = await createQA({
    port,
    apiPort,
    appApiPort: apiPort,
    dir: process.cwd(),
    webkit,
  });
  try {
    await qa.query("update members set locale='ru' where slot=2");
    // Synthetic card contents, no real people, accounts or production hosts.
    await qa.query(`insert into saitnal_private.quiz_cards
      select id,jsonb_build_object('id',id,'category','intimate','level',4,'mode',mode,
        'question',jsonb_build_object('ko','비공개 예시','ru','Личный пример'),
        'defaultRandom',false,'tags','["bold"]'::jsonb,'choices',
        case when mode='talk' then '[]'::jsonb else '[{"id":"a","ko":"가","ru":"А"},{"id":"b","ko":"나","ru":"Б"}]'::jsonb end)
      from (select mode,mode||'_'||lpad(i::text,3,'0') as id from (values('balance',81),('guess',53),('talk',53)) as t(mode,n)
        cross join lateral generate_series(n,n+9) i) ids`);
    const ko = await qa.open("wonseok", {
      tab: "home",
      width: 375,
      height: 812,
    });
    const ru = await qa.open("yana", {
      tab: "home",
      width: 390,
      height: 844,
      standalone: true,
    });
    for (const p of [ko, ru]) {
      await enter(p);
      await tap(p, p === ko ? "우리 중에 누가 더?" : "Кто из нас?");
      await p.locator("input[value=member_1]").waitFor({ state: "attached" });
      assert.equal(await p.locator(".question-card label.option").count(), 4);
      for (const width of [375, 390, 393, 402, 430, 440]) {
        await p.setViewportSize({ width, height: 812 });
        assert.ok(
          await p.evaluate(
            () => document.documentElement.scrollWidth <= innerWidth,
          ),
          String(width),
        );
      }
    }
    await tap(ko, "즐겨찾기");
    await tap(ko, "이 질문 함께 풀기");
    await tap(ko, "초대 취소").catch(() => {
      throw new Error("no explicit invitation");
    });
    await ko.getByRole("button", { name: "이 질문 함께 풀기" }).waitFor();
    await ko.locator(".question-card label.option").first().click();
    // Lose a successful POST response. The retry must recover the immutable
    // value through SELECT, even when the user taps twice or changes the draft.
    let attempts = 0;
    await ko.route("**/rest/v1/answers?*", async (route) => {
      const req = route.request();
      if (req.method() !== "POST") return route.fallback();
      attempts++;
      if (attempts === 1) {
        const row = req.postDataJSON();
        await qa.restAs(qa.users[0], "answers", "POST", row);
        return route.abort("failed");
      }
      return route.fulfill({
        status: 409,
        headers: { "access-control-allow-origin": qa.site },
        json: { code: "23505", message: "duplicate" },
      });
    });
    await ko
      .locator(".question-card form button.primary")
      .evaluate((button) => {
        button.click();
        button.click();
      });
    await ko.locator(".question-card [role=alert]").waitFor();
    assert.equal(attempts, 1);
    await ko.locator(".question-card label.option").last().click();
    await tap(ko, "내 답변 확정");
    await ko.getByText("이미 확정한 답변을 불러왔어요.").waitFor();
    assert.equal(attempts, 2);
    assert.deepEqual(
      (await qa.tables("answers")).map((a) => a.body),
      ["member_1"],
    );
    await ko.locator(".answer").first().waitFor();
    assert.equal((await qa.restAs(qa.users[1], "answers?select=id")).length, 0);
    await tap(ko, /에게 초대 보내기/);
    await ko.getByRole("button", { name: "초대 취소" }).waitFor();
    await ru.reload();
    await ru.locator("nav.tabs button").nth(4).click();
    await tap(ru, /Ответить вместе/);
    await ru.locator(".question-card label.option").first().click();
    await tap(ru, "Подтвердить ответ");
    await ru.locator(".question-card .answer").nth(1).waitFor();
    await ru
      .getByText(/Мы совпали/)
      .first()
      .waitFor();
    assert.equal((await qa.tables("answers")).length, 2);
    await tap(ko, "한 줄 토크");
    const area = ko.locator(".question-card textarea");
    await area.fill("draft-test");
    await ko.waitForTimeout(650);
    await ko.reload();
    await enter(ko);
    await ko.waitForFunction(
      () =>
        document.querySelector(".question-card textarea")?.value ===
        "draft-test",
    );
    assert.equal(
      await ru.evaluate(() =>
        JSON.stringify(localStorage).includes("draft-test"),
      ),
      false,
    );
    for (const p of [ko, ru]) {
      await p.locator("summary").filter({ hasText: "L4" }).click();
      await tap(p, p === ko ? "내가 동의하기" : "Даю согласие");
      await p
        .getByRole("button", {
          name: p === ko ? "내 동의 철회" : "Отозвать согласие",
        })
        .waitFor();
      if (p === ko)
        assert.equal(
          await p.getByRole("button", { name: "L4 주제 열기" }).count(),
          0,
        );
    }
    const open = async () => {
      const section = ru.locator("details").filter({ hasText: "L4" }).last();
      if (!(await section.evaluate((el) => el.open)))
        await section.locator("summary").click();
      await tap(ru, "Открыть L4");
    };
    await open();
    await ru
      .locator(".question-card h2")
      .filter({ hasText: "Личный пример" })
      .waitFor();
    await ru.evaluate(() => window.dispatchEvent(new Event("offline")));
    await ru
      .getByText("Личный пример", { exact: true })
      .waitFor({ state: "hidden" });
    assert.equal(
      await ru.evaluate(() =>
        JSON.stringify(localStorage).includes("Личный пример"),
      ),
      false,
    );
    await ru.evaluate(() => window.dispatchEvent(new Event("online")));
    await open();
    await ru.getByText("Личный пример", { exact: true }).first().waitFor();
    await tap(ko, "내 동의 철회");
    await ru
      .getByText("Личный пример", { exact: true })
      .first()
      .waitFor({ state: "hidden", timeout: 9500 });
    await ru.reload();
    await enter(ru);
    assert.equal(
      await ru.getByText("Личный пример", { exact: true }).count(),
      0,
    );
    // Same browser profile, different logged-in member.
    await ko.locator(".account-button").click();
    await tap(ko.locator("dialog[open]").last(), "로그아웃");
    await ko.locator("label[data-person=yana]").click();
    await ko.locator("input[name=password]").fill(qa.loginPin);
    await tap(ko, /^(로그인|Войти)$/);
    await enter(ko);
    await tap(ko, "Ответ в одну строку");
    assert.equal(await ko.locator(".question-card textarea").inputValue(), "");
    assert.equal(
      await ko.locator(".question-card [aria-pressed=true]").count(),
      0,
    );
    assert.equal(
      await ko.getByText("Личный пример", { exact: true }).count(),
      0,
    );
    assert.deepEqual(qa.errors, []);
    console.log(
      webkit ? "WebKit" : "Chromium",
      "KO/RU · six widths · private replies · invitation · drafts · L4 OK",
    );
  } finally {
    await qa.close();
  }
}
(async () => {
  const server = spawn(
    process.execPath,
    ["node_modules/next/dist/bin/next", "start", "-p", String(port)],
    { stdio: "inherit" },
  );
  try {
    for (let i = 0; i < 100; i++) {
      try {
        if ((await fetch("http://127.0.0.1:" + port + "/api/version")).ok)
          break;
      } catch {}
      await wait(200);
    }
    for (const webkit of [false, true]) await pair(webkit);
  } finally {
    if (server.exitCode === null) {
      server.kill();
      await once(server, "exit");
    }
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
