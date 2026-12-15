import assert from "node:assert/strict";
import test from "node:test";
import { candidates, geocodeHome } from "../lib/homeGeocode.ts";
import { parseHomeInput } from "../lib/homeInput.ts";
import { changePreview, startPreview } from "../lib/importLocation.ts";

const road = "가상시 예시구 별빛로 123";
const row = {
  roadAddress: road + " (은하동)",
  jibunAddress: "가상시 예시구 은하동 12-3",
  addressElements: [{ types: ["BUILDING_NAME"], longName: "행복아파트" }],
  x: "127.1",
  y: "36.2",
};
const success = (addresses, totalCount = addresses.length) => ({
  v2: { addresses, meta: { totalCount } },
});
const make = (geocode) => ({ Status: { OK: 200 }, geocode });

test("home address calls geocoding once with only the public part, x is longitude", async () => {
  const { query } = parseHomeInput(road + ", 101동 1203호 / 메모");
  const calls = [];
  const service = make((params, cb) => {
    calls.push(params);
    cb(200, success([row]));
  });
  const [item] = await geocodeHome(
    service,
    query,
    new AbortController().signal,
  );
  assert.deepEqual(calls, [{ query: road, count: 10 }]);
  assert.deepEqual(item, {
    title: "행복아파트",
    roadAddress: row.roadAddress,
    address: row.jibunAddress,
    source: "address",
    lat: 36.2,
    lng: 127.1,
    partial: false,
  });
  assert.equal(candidates("은하동 12-3", success([row]))[0].partial, false);
  assert.equal(candidates("빛로 123", success([row]))[0].partial, true);
  assert.equal(candidates("은하동 12", success([row]))[0].partial, true);
});

test("reference never becomes the chosen home by centering, zooming or cancelling", () => {
  const [item] = candidates(road, success([row]));
  let s = startPreview(item);
  const center = s.origin;
  s = changePreview(s, {
    type: "view",
    view: { center, zoom: 18 },
    dragged: true,
  });
  assert.equal(s.point, undefined);
  assert.equal(
    changePreview(s, { type: "tap", point: center }).point,
    undefined,
  );
  const chosen = { lat: 36.3, lng: 127.2 };
  s = changePreview(s, { type: "tap", point: chosen });
  s = changePreview(s, { type: "adjust" });
  s = changePreview(s, {
    type: "view",
    view: { center, zoom: 18 },
    dragged: true,
  });
  assert.equal(s.point, undefined);
  assert.deepEqual(changePreview(s, { type: "cancel" }).point, chosen);
});

test("geocoding discards swapped, empty and invalid coords, retains ambiguity and source order", () => {
  for (const bad of [
    { x: 36, y: 127 },
    { x: "" },
    { x: null },
    { x: "Infinity" },
    { y: 0 },
    { x: 1279999999 },
    { y: "36.2junk" },
  ])
    assert.deepEqual(candidates(road, success([{ ...row, ...bad }])), []);
  assert.deepEqual(candidates(road, success([])), []);
  assert.equal(candidates(road, success([row], 5))[0].partial, true);
  assert.deepEqual(
    candidates(road, success([row, { ...row, x: "127.2" }])).map((p) => p.lng),
    [127.1, 127.2],
  );
  assert.throws(() => candidates(road, {}), /연결/);
});

test("generic SDK errors, authentication and quota never expose the address or raw errors", async () => {
  for (const [status, pattern] of [
    [401, /인증/],
    [403, /인증/],
    [429, /한도/],
    [500, /실패/],
  ]) {
    await assert.rejects(
      geocodeHome(
        make((_, cb) => cb(status)),
        road,
        new AbortController().signal,
      ),
      pattern,
    );
  }
  await assert.rejects(
    geocodeHome(
      make(() => {
        throw Error(road);
      }),
      road,
      new AbortController().signal,
    ),
    (e) => !e.message.includes(road),
  );
});

test("cancelled search ignores its late SDK callback and issues no further request", async () => {
  let complete,
    calls = 0;
  const service = make((_, cb) => {
    complete = cb;
    calls++;
  });
  const request = new AbortController();
  const pending = geocodeHome(service, road, request.signal);
  request.abort();
  complete(200, success([row]));
  await assert.rejects(pending);
  await assert.rejects(geocodeHome(service, road, request.signal));
  assert.equal(calls, 1);
});
