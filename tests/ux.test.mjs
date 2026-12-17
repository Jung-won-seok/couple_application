import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { runInNewContext } from "node:vm";
import { goalProgress, coordinate } from "../lib/ux.ts";
import { mediaError } from "../lib/r2Transfer.ts";

test("13 decimal totals and overage never round a partial goal to completion", () => {
  for (const amount of [994, 995, 999, 1000, 1001]) {
    const result = goalProgress(
      [{ amount: amount - 0.01 }, { amount: 0.01 }],
      1000,
    );
    assert.equal(result.reached, amount >= 1000);
    assert.equal(result.percent, Math.min(100, amount / 10));
    assert.equal(result.difference, Math.abs(amount - 1000));
  }
});
test("23 one comma or period per coordinate, malformed inputs rejected", () => {
  for (const n of ["36.35042", "127.38455", "-35.291"])
    assert.equal(coordinate(n.replace(".", ",")), Number(n));
  for (const n of ["1,2,3", "1.2,3", "1,", "1e4", "", ",1"])
    assert.ok(Number.isNaN(coordinate(n)));
});
test("09 active and predicted stops are distinct, A, B, month, forecast and stale remain distinct", () => {
  const messages = new Set();
  for (const [reason, blocked] of [
    ["storage", true],
    ["storage", false],
    ["a", false],
    ["b", true],
    ["monthly", true],
    ["forecast", true],
    ["unknown", false],
  ]) {
    const e = mediaError(507, { reason, blocked, projected: 9e9 });
    assert.ok(e.limited);
    assert.equal(e.limit.reason, reason);
    messages.add(e.message);
    assert.equal(
      e.message.includes("더 작은"),
      reason === "storage" && !blocked,
    );
  }
  assert.equal(messages.size, 7);
});
test("33 the worker persists only ko/ru, honours app language and sends a safe navigation intent", async () => {
  const handlers = {},
    shown = [],
    messages = [],
    stored = new Map(),
    cache = { put: async (k, v) => stored.set(k, await v.text()) };
  const clients = {
    matchAll: async () => [
      {
        url: "https://local.test/#album",
        postMessage: (v) => messages.push(v),
        focus() {},
      },
    ],
  };
  const self = {
    clients,
    navigator: { language: "ko" },
    location: { origin: "https://local.test" },
    addEventListener: (name, fn) => (handlers[name] = fn),
    registration: { showNotification: async (...args) => shown.push(args) },
  };
  const source = await readFile(
    new URL("../public/sw.js", import.meta.url),
    "utf8",
  );
  const context = {
    self,
    URL,
    Response,
    caches: {
      open: async () => cache,
      match: async (k) => new Response(stored.get(k)),
    },
  };
  runInNewContext(source, { ...context });
  const fire = async (name, props) => {
    let promise;
    handlers[name]({ ...props, waitUntil: (p) => (promise = p) });
    await promise;
  };
  await fire("message", { data: { displayLanguage: "ru" } });
  await fire("message", { data: { displayLanguage: "private" } });
  assert.deepEqual([...stored.values()], ["ru"]);
  runInNewContext(source, { ...context });
  await fire("push", { data: { filename: "private" } });
  assert.match(shown[0][1].body, /хранилища/);
  await fire("notificationclick", { notification: { close() {} } });
  assert.equal(JSON.stringify(messages), '[{"type":"open-storage"}]');
  assert.doesNotMatch(JSON.stringify(shown), /private/);
});
