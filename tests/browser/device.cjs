const assert = require("node:assert/strict");
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const tap = (p, name) =>
  p.getByRole("button", { name, exact: true }).first().click({ timeout: 4500 });
module.exports = async function deviceChecks(qa, capture, navigate) {
  let p;
  const shot = (name) => capture(p, name),
    tab = (i) => navigate(p, i);
  p = await qa.open("wonseok", {
    width: 375,
    height: 812,
    tab: "home",
    standalone: true,
    dpr: 1,
    serviceWorkers: "allow",
  });
  p.setDefaultTimeout(5000);
  const data = {
    connected: true,
    mock: true,
    consented: true,
    summary: {
      originals: 0,
      posters: 0,
      playback: 0,
      pending: 0,
      legacy: 0,
      migrated: 0,
    },
  };
  let fail = false;
  await p.route("**/api/drive", (r) =>
    r.fulfill(fail ? { status: 503 } : { json: data }),
  );
  const push = async (p) =>
    p.evaluate(() =>
      navigator.serviceWorker.dispatchEvent(
        new MessageEvent("message", {
          origin: location.origin,
          data: { type: "open-storage" },
        }),
      ),
    );
  await tab(1);
  await tap(p, "일정 추가");
  await p.locator("dialog input[name=title]").fill("남아있는 글");
  await push(p);
  await wait(360);
  assert.equal(
    await p.locator("dialog input[name=title]").inputValue(),
    "남아있는 글",
  );
  p.once("dialog", (d) => d.accept());
  await tap(p, "닫기");
  const panel = p.locator("details[open]").filter({ hasText: "저장소 관리" });
  if (process.env.NEXT_PUBLIC_SAITNAL_STORAGE === "prepare-drive") {
    await panel.getByText("Google Drive 연결 준비 중").waitFor();
    await panel.getByText(/Supabase.*50MB/).waitFor();
    assert.doesNotMatch(await panel.innerText(), /사용량 다시 확인|0 MB/);
  } else {
    await panel.getByText("사잇날 원본").waitFor();
    await panel.getByText(/0 MB/).first().waitFor();
    await shot("11-zero");
    fail = true;
    await tap(p, "사용량 다시 확인");
    await panel.getByText(/연결 상태를 확인하지 못했어요/).waitFor();
    assert.doesNotMatch(await panel.innerText(), /0 MB/);
    await shot("11-fail");
    fail = false;
    await tap(p, "사용량 다시 확인");
    await panel.getByText("사잇날 원본").waitFor();
  }

  await p.context().close();
  p = await qa.open("yana", {
    width: 375,
    height: 812,
    tab: "home",
    standalone: true,
    dpr: 1,
    serviceWorkers: "allow",
  });
  await push(p);
  await wait(530);
  assert.equal(await p.locator("dialog[open]").count(), 0);
  console.log("non admin denied");

  await p.context().close();
};
