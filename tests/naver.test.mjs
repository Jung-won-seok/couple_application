import test from "node:test";
import assert from "node:assert/strict";
import {
  canNavigate,
  naverApp,
  naverLink,
  naverSearch,
  naverWeb,
  parsePin,
} from "../lib/naver.ts";

const site = "https://saitnal.vercel.app";
const place = {
  name: "테스트 #1 + 빵 & 커피 🍞",
  address: "대전 유성구",
  lat: 36.35,
  lng: 127.38,
};
const entry = "https://map.naver.com/p/entry/place/12345";
const short = "https://naver.me/A1b2C3d4";

test("지도·플레이스 링크는 허용 경로만 남기고 공유 추적값을 제거한다", () => {
  assert.equal(naverLink("  HTTPS://NAVER.ME/A1b2C3d4/?share=true  "), short);
  assert.equal(
    naverLink(entry + "?placePath=%252Fhome&c=15.00,0,0,0,dh#test"),
    entry + "?c=15.00,0,0,0,dh",
  );
  assert.equal(
    naverLink("https://map.naver.com/p?c=16,0,0,0,dh"),
    "https://map.naver.com/p?c=16,0,0,0,dh",
  );
  for (const link of [
    "https://m.place.naver.com/restaurant/123/home",
    "https://pcmap.place.naver.com/place/12345/review/visitor",
    "https://place.naver.com/cafe/12345",
    "https://map.naver.com/v5/entry/place/12345",
    "https://map.naver.com/p/search/" +
      encodeURIComponent("대전 빵집") +
      "/place/12345",
  ]) {
    assert.equal(naverLink(link), link);
    assert.equal(naverLink(naverLink(link)), link);
  }
});

test("외부 호스트, 임의 스킴, 리디렉션, 모호한 주소는 저장하지 않는다", () => {
  for (const link of [
    "",
    "javascript:alert(1)",
    "nmap://place?lat=36&lng=127",
    "http://naver.me/QWER",
    "https://naver.me.evil.invalid/abcde",
    "https://naver.me@evil.invalid/abcd",
    "https://user:pass@map.naver.com/p/entry/place/123",
    "https://@naver.me/abcd",
    "https://map.naver.com:443/p/place/123",
    "https://map.naver.com./p/place/123",
    "https://map.naver.com/redirect",
    "https://naver.me/path/path",
    "https://m.place.naver.com/untrusted/123",
    "https://naver.me/%2e%2e/abcd",
    "https://map.naver.com/p/search/%2f%2fevil.invalid",
    "https://map.naver.com/p/search/..",
    "https://map.naver.com/p/search/%zz",
    "https://map.naver.com/p/search/" + "가".repeat(300),
    "https://map.naver.com\\@evil.invalid/p/place/123",
    "https://naver.\nme/abcd",
    entry + "?redirect_uri=https://evil.invalid",
    short + "?%75rl=https://evil.invalid",
  ])
    assert.equal(naverLink(link), null, link);
});

test("장소 링크의 명시적 좌표 쌍만 후보로 제안한다", () => {
  const raw = entry + "?lng=127.38&lat=36.35&c=15,0,0,0,dh";
  assert.deepEqual(parsePin(raw), { lat: 36.35, lng: 127.38 });
  assert.equal(naverLink(raw), entry + "?lat=36.35&lng=127.38&c=15,0,0,0,dh");
  for (const link of [
    entry,
    short,
    short + "?lat=36&lng=127",
    entry + "?lat=36",
    entry + "?lat=36&lng=127&lat=37",
    entry + "?lng=36&lat=127",
    entry + "?lat=3.6e1&lng=127",
    entry + "?lat=NaN&lng=Infinity",
    entry + "?lat=36.2&lng=140.0",
    entry + "?c=127,36,12,0,dh",
    "https://map.naver.com/p/search/coffee?lat=36&lng=127",
    "https://example.invalid/p/entry/place/12345?lat=36&lng=127",
  ])
    assert.equal(parsePin(link), null, link);
});

test("웹에서는 유효한 공유 링크를 우선하고 아니면 이름과 주소로 검색한다", () => {
  assert.equal(naverWeb({ ...place, naver_url: short }), short);
  const result = new URL(
    naverWeb({ ...place, naver_url: "https://evil.invalid" }),
  );
  assert.equal(result.origin, "https://map.naver.com");
  assert.equal(
    decodeURIComponent(result.pathname),
    "/p/search/" + place.name + " " + place.address,
  );
  assert.equal(result.hash + result.search, "");
  assert.equal(naverSearch("  "), "https://map.naver.com/p");
  assert.equal(naverSearch(".."), "https://map.naver.com/p");
  assert.equal(
    naverSearch("a/b + c"),
    "https://map.naver.com/p/search/a%2Fb%20%2B%20c",
  );
});

test("마커에는 좌표와 장소명을, 길찾기에는 목적지만 넘기고 앱 식별값은 웹 원점으로 제한한다", () => {
  const link = new URL(naverApp(place, site + "/private?hidden=1#secret"));
  assert.equal(link.protocol, "nmap:");
  assert.equal(link.host, "place");
  assert.deepEqual(Object.fromEntries(link.searchParams), {
    lat: "36.35",
    lng: "127.38",
    name: place.name,
    appname: site,
  });
  assert.ok(link.href.includes("%20"));
  assert.equal(link.href.includes("+"), false);
  const local = "http://localhost:3000";
  for (const [mode, route] of [
    ["transit", "public"],
    ["car", "car"],
    ["walk", "walk"],
  ]) {
    const routeLink = new URL(naverApp(place, local, mode));
    assert.equal(routeLink.host + routeLink.pathname, "route/" + route);
    assert.deepEqual(Object.fromEntries(routeLink.searchParams), {
      dlat: "36.35",
      dlng: "127.38",
      dname: place.name,
      appname: local,
    });
  }
  assert.throws(() => naverApp(place, "javascript:bad()"));
});

test("위치가 없거나 앱 범위를 벗어난 경우에 검색으로 전환한다", () => {
  assert.equal(canNavigate({ lat: 31.43, lng: 122.37 }), true);
  assert.equal(canNavigate({ lat: 44.35, lng: 132 }), true);
  for (const coords of [
    { lat: null },
    { lng: null },
    { lat: NaN },
    { lng: Infinity },
    { lng: 135 },
  ]) {
    const target = { ...place, ...coords };
    assert.equal(canNavigate(target), false);
    const url = new URL(naverApp(target, site, "walk"));
    assert.equal(url.host, "search");
    assert.deepEqual(Object.fromEntries(url.searchParams), {
      query: place.name + " " + place.address,
      appname: site,
    });
  }
});
