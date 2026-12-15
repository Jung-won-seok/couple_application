import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { readSearchResults, searchRequest } from "../lib/localSearch.ts";
import { changePreview, startPreview } from "../lib/importLocation.ts";
import { POST } from "../app/api/places/search/route.ts";

const query = "대전 빵 & 커피 + #1";
const api = "https://naverapihub.apigw.ntruss.com/search/v1/local";
const sample = {
  items: [
    {
      title: "<b>테스트</b> B",
      link: "https://example.test/b",
      mapx: "1273800000",
      mapy: "363500000",
    },
    {
      title: "테스트 A",
      link: "https://example.test/a",
      mapx: 128.6,
      mapy: 35.87,
    },
  ],
};

test("공유 링크 후보는 참고용이며 탐색·탭·취소만으로 검색 좌표가 복제되지 않는다", () => {
  const [first, second] = readSearchResults(sample);
  let state = startPreview(first);
  assert.deepEqual(state.origin, { lat: first.lat, lng: first.lng });
  assert.equal(state.point, undefined);
  const dispatch = (event) => { state = changePreview(state, event); };
  dispatch({ type: "tap", point: first });
  assert.equal(state.point, undefined);
  const view = { center: { lat: 35.7, lng: 127.5 }, zoom: 15 };
  dispatch({ type: "view", view, dragged: true });
  assert.equal(state.point, undefined);
  const selected = { lat: 35.71, lng: 127.51 };
  dispatch({ type: "tap", point: { ...selected, title: "전달 금지" } });
  dispatch({ type: "view", view, dragged: true });
  assert.deepEqual(state.point, selected, "일반 지도 이동은 직접 찍은 위치를 바꾸지 않는다");
  dispatch({ type: "adjust" });
  assert.deepEqual(state.view.center, selected);
  dispatch({ type: "view", view, dragged: true });
  assert.deepEqual(state.point, view.center);
  dispatch({ type: "cancel" });
  assert.deepEqual(state.point, selected);
  assert.deepEqual(state.view, view);
  dispatch({ type: "reset", origin: second });
  assert.deepEqual(state, startPreview(second));
  assert.equal(state.point, undefined);
});

test("위치 조정은 직접 움직인 중앙 핀만 확정하며 줌과 초기화만으로 위치가 생기지 않는다", () => {
  const origin = { lat: 36.5, lng: 127.3 };
  const initial = changePreview(startPreview(origin), { type: "adjust" });
  const shifted = { lat: 36.51, lng: 127.32 };
  const move = (state, center, dragged) => changePreview(state, {
    type: "view", view: { center, zoom: 18 }, dragged,
  });
  assert.equal(move(initial, origin, true).point, undefined);
  assert.equal(move(initial, shifted, false).point, undefined);
  assert.equal(move(initial, { lat: NaN, lng: 125 }, true).point, undefined);
  const adjusted = move(initial, shifted, true);
  assert.deepEqual(adjusted.point, shifted);
  assert.equal(move(adjusted, origin, true).point, undefined);
  assert.equal(changePreview(adjusted, { type: "cancel" }).point, undefined);
  assert.equal(changePreview(adjusted, { type: "reset", origin }).point, undefined);
});

test("지역 검색은 API HUB에 UTF-8 검색어 한 개와 첫 페이지 최대 다섯 건만 요청한다", () => {
  const url = searchRequest(query);
  assert.equal(url.origin + url.pathname, api);
  assert.deepEqual(Object.fromEntries(url.searchParams), {
    query,
    display: "5",
    start: "1",
    sort: "random",
    format: "json",
  });
  assert.equal(url.hash, "");
});

test("검색 결과 순서와 원문 링크를 보존하고 경도·위도와 좌표 단위를 구분한다", () => {
  const results = readSearchResults(sample);
  assert.deepEqual(
    results.map((r) => [r.title, r.link, r.lat, r.lng]),
    [
      ["테스트 B", "https://example.test/b", 36.35, 127.38],
      ["테스트 A", "https://example.test/a", 35.87, 128.6],
    ],
  );
  assert.equal(sample.items[0].title, "<b>테스트</b> B");
  assert.deepEqual(readSearchResults({ items: [] }), []);
  assert.throws(() => readSearchResults({ error: "bad data" }));
});

test("제목은 React 텍스트로 출력하고 잘못된 원문 주소와 좌표를 제외한다", () => {
  for (const link of [
    "javascript:bad()",
    "data:text/html,abc",
    "https://user@example.test",
    "//example.test",
  ]) {
    const [item] = readSearchResults({
      items: [
        {
          title: "&lt;img src=x onerror=bad()&gt; &amp; 빵",
          link,
          mapx: "not-number",
          mapy: "970000000",
        },
      ],
    });
    const html = renderToStaticMarkup(
      createElement("strong", null, item.title),
    );
    assert.doesNotMatch(html, /<img/);
    assert.match(html, /빵/);
    assert.equal(item.link, "");
    assert.equal(item.lat, null);
    assert.equal(item.lng, null);
  }
});

// Run the real route and Supabase client entirely against an in-memory fetch.
// No developer credentials, network, customer sessions or database writes.
function setup(t) {
  const previous = process.env;
  const settings = {
    NODE_ENV: "test",
    NEXT_PUBLIC_SUPABASE_URL: "https://supabase.example.test",
    NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: randomUUID(),
    NAVER_SEARCH_CLIENT_ID: randomUUID(),
    NAVER_SEARCH_CLIENT_SECRET: randomUUID(),
  };
  process.env = settings;
  t.after(() => {
    process.env = previous;
  });
  const user = randomUUID();
  const bearer = "Bearer " + randomUUID();
  const calls = [];
  const state = {
    slot: 1,
    authenticated: true,
    response: () => Response.json(sample),
  };
  t.mock.method(globalThis, "fetch", async (input, init) => {
    const request = new Request(input, init);
    const url = new URL(request.url);
    calls.push(request);
    if (url.origin + url.pathname === api) return state.response();
    if (
      url.origin !== settings.NEXT_PUBLIC_SUPABASE_URL ||
      request.headers.get("authorization") !== bearer
    )
      throw new Error("Unexpected endpoint");
    if (url.pathname === "/auth/v1/user")
      return state.authenticated
        ? Response.json({ id: user })
        : Response.json({ message: "Invalid session" }, { status: 401 });
    if (
      url.pathname === "/rest/v1/members" &&
      url.searchParams.get("user_id") === "eq." + user
    )
      return Response.json(state.slot ? [{ slot: state.slot }] : []);
    throw new Error("Unexpected database access");
  });
  function request(data = { query }, headers = {}) {
    return POST(
      new Request("https://saitnal.example.test/api/places/search", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: bearer,
          ...headers,
        },
        body: JSON.stringify(data),
      }),
    );
  }
  return { state, settings, calls, request };
}

test("잘못된 요청, 누락된 검색 키와 교차 출처 요청에는 외부 호출이 없다", async (t) => {
  const { settings, calls, request } = setup(t);
  assert.equal((await request(undefined, { Authorization: "" })).status, 401);
  assert.equal(
    (await request(undefined, { "Sec-Fetch-Site": "cross-site" })).status,
    403,
  );
  assert.equal(
    (await request(undefined, { "Content-Type": "text/plain" })).status,
    415,
  );
  assert.equal((await request({ query: "   " })).status, 400);
  assert.equal((await request({ query: "a".repeat(81) })).status, 400);
  delete settings.NAVER_SEARCH_CLIENT_SECRET;
  assert.equal((await request()).status, 503);
  assert.equal(calls.length, 0);
});

test("유효하지 않은 로그인 및 커플 외부 계정은 네이버 검색을 호출하지 못한다", async (t) => {
  const { state, calls, request } = setup(t);
  state.authenticated = false;
  assert.equal((await request()).status, 401);
  state.authenticated = true;
  for (const slot of [null, 3]) {
    state.slot = slot;
    assert.equal((await request()).status, 403);
  }
  assert.equal(
    calls.some((call) => call.url.startsWith(api)),
    false,
  );
});

test("두 계정은 각각 새 결과를 받으며 인증값·메모를 전달하거나 조회 결과를 저장하지 않는다", async (t) => {
  const { settings, state, calls, request } = setup(t);
  for (const slot of [1, 2]) {
    state.slot = slot;
    const res = await request({ query, memo: "개인 메모", lat: 1, lng: 2 });
    assert.equal(res.status, 200);
    assert.match(res.headers.get("cache-control"), /no-store/);
    assert.equal(res.headers.get("vary"), "Authorization");
    assert.deepEqual(await res.json(), { items: readSearchResults(sample) });
    const upstream = calls.at(-1);
    assert.equal(upstream.url, searchRequest(query).href);
    assert.equal(
      upstream.headers.get("X-NCP-APIGW-API-KEY-ID"),
      settings.NAVER_SEARCH_CLIENT_ID,
    );
    assert.equal(
      upstream.headers.get("X-NCP-APIGW-API-KEY"),
      settings.NAVER_SEARCH_CLIENT_SECRET,
    );
    assert.equal(upstream.headers.has("Authorization"), false);
    assert.equal(upstream.cache, "no-store");
    assert.equal(upstream.redirect, "error");
  }
  assert.equal(calls.filter((call) => call.url.startsWith(api)).length, 2);
  assert.ok(calls.every((call) => call.method === "GET"));
});

test("검색 한도와 서비스 장애를 구분하고 상위 오류 본문을 노출하지 않는다", async (t) => {
  const { state, request } = setup(t);
  for (const [reply, status] of [
    [() => Response.json({ message: "private" }, { status: 429 }), 429],
    [() => Response.json({ message: "private" }, { status: 500 }), 502],
    [() => Response.json({ unexpected: "private" }), 502],
    [
      () => {
        throw new Error("private");
      },
      502,
    ],
  ]) {
    state.response = reply;
    const res = await request();
    assert.equal(res.status, status);
    assert.match(res.headers.get("cache-control"), /no-store/);
    assert.doesNotMatch(await res.text(), /private/);
  }
});
