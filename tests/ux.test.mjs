import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { runInNewContext } from "node:vm";
import { goalProgress, coordinate } from "../lib/ux.ts";
import { mediaError } from "../lib/mediaTransfer.ts";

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
test("Drive capacity and transient rate limits have distinct recovery messages", () => {
  assert.ok(mediaError(507).limited);
  assert.notEqual(mediaError(429).message,mediaError(507).message);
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
