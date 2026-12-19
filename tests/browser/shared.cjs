const assert = require("node:assert/strict");
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const tap = (p, name) =>
  p
    .getByRole("button", { name, exact: typeof name === "string" })
    .first()
    .click({ timeout: 5000 });
const closed = (p) =>
  p.locator("dialog[open]").waitFor({ state: "hidden", timeout: 4500 });
const submit = async (p) => {
  await p.locator("dialog button.primary").click({ timeout: 4000 });
  await closed(p);
  await wait(260);
};
async function shared(_qa, ko, ru, shot, tab) {
  for (const p of [ko, ru]) {
    await tab(p, 0);
    await tab(p, 4);
  }
  for (const page of [ko, ru]) {
    const menu = page.locator(".feature-grid");
    await menu.getByRole("button", { name: /커플 게임|Игры для двоих/ }).waitFor();
    assert.equal(await menu.getByRole("button", { name: /위시리스트|Желания/ }).count(), 0);
    assert.equal(await menu.locator(":scope > button").count(), 4);
  }
  await tap(ko, /함께 듣는 음악/);
  for (const song of ["겨울", "봄"]) {
    await tap(ko, /추천곡 추가/);
    for (const [key, text] of Object.entries({
      title: song,
      artist: "Duo",
      url: "https://example.test/demo",
    }))
      await ko.locator("dialog input[name=" + key + "]").fill(text);
    await submit(ko);
  }
  await tap(ko, "수정");
  await ko.locator("dialog input[name=url]").fill("https://example.test/fixed");
  await submit(ko);
  await ko.reload();
  await tap(ko, /함께 듣는 음악/);
  await ru.reload();
  await tap(ru, /Наша музыка/);
  for (const p of [ko, ru]) {
    await p
      .locator('a.music-link[href*="fixed"]')
      .first()
      .waitFor({ timeout: 4000 });
    assert.equal(await p.locator("a.music-link").count(), 2);
    for (const a of await p.locator("a.music-link").all()) {
      await a.scrollIntoViewIfNeeded();
      const h = await a.evaluate((el) => {
        const b = el.getBoundingClientRect();
        return [
          b.height,
          ...[b.top + 2, b.bottom - 2].map((y) =>
            el.contains(document.elementFromPoint(b.x + b.width / 2, y)),
          ),
        ];
      });
      assert.ok(h[0] >= 44 && h[1] && h[2], JSON.stringify(h));
    }
  }
  await shot(ru, "29-music");
  console.log(
    "14,29 no wishlist, two song rows in both languages",
  );
  await tap(ko, /우리 메뉴로/);
  await tap(ko, /나에 대해 알아줬으면 해/);
  await tap(ko, "카드 쓰기");
  const source = "함께 산책해요. ".repeat(27).trim();
  await ko.locator("dialog textarea").first().fill(source);
  await ko.locator("dialog input[type=checkbox]").first().check();
  await ko.locator("dialog textarea").last().fill("Прогуляемся вместе?");
  await submit(ko);
  await tap(ru, /Назад в «Мы»/);
  await tap(ru, /Что я хочу рассказать/);
  await tap(ru, /Записи ·/);
  await ru.getByText("Прогуляемся вместе?").waitFor({ timeout: 4500 });
  assert.equal(await ru.getByText("Перевод автора").count(), 1);
  await shot(ru, "37-translation");
  await tap(ru, "Показать оригинал");
  await ru.getByText(source).waitFor({ timeout: 4500 });
  assert.equal(await ru.getByRole("button", { name: "Изменить" }).count(), 0);
  console.log("37 shared translation, original and author only editing");
}
module.exports = { shared };
