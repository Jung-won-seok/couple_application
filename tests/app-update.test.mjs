import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { runInNewContext } from "node:vm";
import {
  protectWrite,
  updateBlocked,
  versionReader,
} from "../lib/appUpdate.ts";

test("서로 다른 컴파일러가 한 빌드 번호를 공유하고 재빌드 시 번호가 바뀐다", async () => {
  const { default: browser } = await import("../next.config.mjs?browser");
  const { default: server } = await import("../next.config.mjs?server");
  const buildId = browser.generateBuildId();
  class DefinePlugin {
    constructor(definitions) {
      this.definitions = definitions;
    }
  }
  for (const compiler of [browser, server]) {
    const options = compiler.webpack(
      { plugins: [] },
      { buildId, webpack: { DefinePlugin } },
    );
    assert.equal(
      JSON.parse(
        options.plugins[0].definitions["process.env.SAITNAL_COMPILED_BUILD"],
      ),
      buildId,
    );
  }
  assert.notEqual(server.generateBuildId(), buildId);
});

test("서비스 워커는 오프라인 안내만 저장하고 API·사진·지도 요청에 개입하지 않는다", async () => {
  const handlers = {},
    stored = [],
    removed = [];
  const origin = "https://app.invalid";
  let fallback;
  runInNewContext(
    await readFile(new URL("../public/sw.js", import.meta.url), "utf8"),
    {
      self: {
        location: { origin },
        addEventListener: (name, cb) => (handlers[name] = cb),
        skipWaiting() {},
        clients: { claim() {} },
      },
      URL,
      Request: class {
        constructor(url) {
          this.url = url;
        }
      },
      caches: {
        open: async () => ({ add: (req) => stored.push(req.url) }),
        keys: async () => [
          "saitnal-shell-v1",
          "saitnal-shell-v2",
          "saitnal-shell-v3",
          "saitnal-notes",
          "other",
        ],
        delete: (key) => removed.push(key),
        match: (name) => name,
      },
      fetch: async () => {
        throw Error("offline");
      },
    },
  );
  for (const phase of ["install", "activate"]) {
    let task;
    handlers[phase]({
      waitUntil: (job) => {
        task = job;
      },
    });
    await task;
  }
  assert.deepEqual(stored, ["/offline.html"]);
  assert.deepEqual(removed, ["saitnal-shell-v1", "saitnal-shell-v2"]);
  for (const path of [
    "/api/login",
    "/api/version",
    "/media/preview",
    "https://tiles.invalid/",
  ]) {
    handlers.fetch({
      request: { mode: "cors", url: new URL(path, origin).href },
      respondWith: () => assert.fail(path),
    });
  }
  handlers.fetch({
    request: { mode: "navigate", url: origin },
    respondWith: (result) => {
      fallback = result;
    },
  });
  assert.equal(await fallback, "/offline.html");
});

test("홈 화면 식별자, 독립 실행과 아이콘 실제 크기가 일치한다", async () => {
  const file = (path) =>
    readFile(new URL("../public/" + path, import.meta.url));
  const manifest = JSON.parse(await file("manifest.webmanifest"));
  assert.equal(manifest.name, "사잇날");
  assert.equal(manifest.short_name, manifest.name);
  assert.equal(manifest.display, "standalone");
  for (const key of ["id", "scope", "start_url"])
    assert.equal(manifest[key], "/");
  assert.ok(manifest.icons.some((icon) => icon.purpose === "maskable"));
  for (const icon of [
    ...manifest.icons,
    { src: "/apple-touch-icon.png", sizes: "180x180" },
  ]) {
    const data = await file(icon.src.slice(1));
    assert.equal(data.toString("ascii", 1, 4), "PNG");
    assert.equal(
      data.readUInt32BE(16) + "x" + data.readUInt32BE(20),
      icon.sizes,
    );
  }
});

test("여러 복귀 이벤트는 같은 요청을 공유하고 수동 확인은 대기 시간을 건너뛴다", async () => {
  const a = randomUUID(),
    b = randomUUID();
  let calls = 0;
  const reader = versionReader(async () => (++calls === 1 ? a : b));
  const first = reader.check();
  assert.equal(reader.check(), first);
  assert.equal(await first, a);
  assert.equal(reader.check(), undefined);
  assert.equal(await reader.check(true), b);
  assert.equal(calls, 2);
});

test("실패한 버전 응답과 중단된 요청 후에도 재확인이 가능하다", async () => {
  const v = randomUUID();
  const broken = versionReader(async () => "invalid");
  await assert.rejects(broken.check());
  assert.equal(broken.check(), undefined);
  let attempts = 0;
  const reader = versionReader(async (signal) => {
    if (attempts++) return v;
    return new Promise((_, reject) =>
      signal.addEventListener("abort", () => reject(signal.reason)),
    );
  });
  const active = reader.check();
  reader.abort();
  await assert.rejects(active, { name: "AbortError" });
  assert.equal(await reader.check(true), v);
});

test("마지막 저장 또는 업로드가 끝나기 전에는 업데이트를 차단하고 오류 시 잠금을 해제한다", async () => {
  let editing = false;
  globalThis.document = { hidden: false, querySelector: () => editing };
  try {
    let finish;
    const upload = protectWrite(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    await assert.rejects(
      protectWrite(async () => {
        throw Error("failed");
      }),
    );
    assert.ok(updateBlocked());
    finish();
    await upload;
    assert.equal(updateBlocked(), false);
    editing = true;
    assert.ok(updateBlocked());
    editing = false;
    document.hidden = true;
    assert.ok(updateBlocked());
  } finally {
    delete globalThis.document;
  }
});
