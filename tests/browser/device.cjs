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
  const snap = {
    bytes: 0,
    reserved: 0,
    monthly: 0,
    forecast: 0,
    a: 0,
    b: 0,
    reservedA: 0,
    reservedB: 0,
    blocked: [],
    alerts: [],
    clearedBytes: 0,
    categories: { temporary: 0, poster: 0, playback: 0, other: 0 },
    lastSync: "2026-12-16T03:05:00Z",
    periodStart: null,
    periodEnd: null,
    stale: false,
  };
  const data = {
    snapshot: snap,
    channels: { email: false, subscribed: true, pushKey: "dummy" },
    removed: 0,
  };
  let fail = false;
  await p.route("**/api/storage", (r) =>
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
  await p.evaluate(() => {
    window.permission = "granted";
    window.subbed = true;
    Object.defineProperty(Notification, "permission", {
      get() {
        return window.permission;
      },
      configurable: true,
    });
    PushManager.prototype.getSubscription = async () =>
      window.subbed ? {} : null;
  });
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
  await p.getByText("휴대폰 푸시 끄기").waitFor();
  const panel = p.locator("details[open]").filter({ hasText: "저장소 관리" });
  await panel.getByText(/R2를 쓰는 파일이 없어요/).waitFor();
  await panel
    .getByText(/0 GB · 0%/)
    .first()
    .waitFor();
  console.log("zero and draft protected");
  await shot("11-zero");
  await p.evaluate(() => {
    window.permission = "denied";
    window.dispatchEvent(new Event("focus"));
  });
  await p.getByText("이 기기 설정에서 알림을 허용해 주세요.").waitFor();
  await shot("33-denied");
  await p.evaluate(() => {
    window.permission = "granted";
    window.subbed = false;
    window.dispatchEvent(new Event("focus"));
  });
  await p.getByText("이 휴대폰에서 알림 받기").waitFor();
  console.log("permission revoked then no device subscription");
  snap.stale = true;
  await tap(p, "사용량 다시 확인");
  await wait(450);
  assert.equal(await panel.locator("progress").count(), 0);
  assert.doesNotMatch(await panel.innerText(), /0%|9 GB/);
  console.log("stale hidden");
  fail = true;
  await tap(p, "사용량 다시 확인");
  await wait(430);
  assert.equal(await panel.locator("progress").count(), 0);
  await panel.getByText(/현재 사용량 확인 불가/).waitFor();
  await shot("11-fail");
  console.log("failed hidden");
  await panel.getByText("이전 확인값").waitFor();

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
