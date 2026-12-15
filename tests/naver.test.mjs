import test from "node:test";
import assert from "node:assert/strict";
import {
  canNavigate,
  naverApp,
  naverLink,
  naverSearch,
  naverWeb,
  parseNaverShare,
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

test("공유 시트의 상호·주소를 구분하고 검색에는 지역과 상호만 제안한다", () => {
  const result = parseNaverShare(
    " [네이버 지도]\r\n 성심당 본점 \r\n\r\n대전광역시 중구 대종로480번길 15\r\n" +
      short + "?utm_source=shared#track ",
  );
  assert.deepEqual(result, {
    url: short,
    name: "성심당 본점",
    address: "대전광역시 중구 대종로480번길 15",
    query: "대전 중구 성심당 본점",
    short: true,
    point: null,
  });
  const branch = parseNaverShare(
    "성심당 대전역점\n대전 동구 중앙로 215\n" + short,
  );
  assert.equal(branch.query, "대전 동구 성심당 대전역점");
  assert.equal(parseNaverShare("[네이버지도] 베이커리\n" + short).name, "베이커리");
  assert.equal(parseNaverShare("여기서 만나자\n" + short).query, "");
  assert.equal(parseNaverShare("개인 메모\n" + short).name, "");
  assert.equal(parseNaverShare(short + "?lat=36&lng=127").point, null);
});

test("공유 링크 뒤의 개인 메모와 링크 형태의 제목은 검색어나 저장 정보로 쓰지 않는다", () => {
  const note = parseNaverShare("[네이버 지도]\n" + short + "\n저녁 8시 약속");
  assert.equal(note.name, "");
  assert.equal(note.query, "");
  const share = parseNaverShare(
    "[네이버 지도]\n첫 번째 지점\n대전 중구 가상로 1\n" + short + "\n내일 7시",
  );
  assert.equal(share.address, "대전 중구 가상로 1");
  assert.equal(share.query, "대전 중구 첫 번째 지점");
  const nested = parseNaverShare("[네이버 지도]\nnaver.me/OtherLink\n" + short);
  assert.equal(nested.query, "");
  assert.equal(nested.name, "");
  assert.equal(parseNaverShare("nmap://search?query=naver.me%2FOtherLink"), null);
  for (const address of ["대전 중구 가상로 123", "서울특별시 종로구 가상동 1-2"]) {
    const only = parseNaverShare("[네이버 지도]\n" + address + "\n" + short);
    assert.equal(only.query, "");
    assert.equal(only.name, "");
    assert.equal(only.address, address);
  }
});

test("지도 URL의 명시적 핀, 장소 ID, 검색어, 화면 중심을 각각 구분한다", () => {
  const pin = { lat: 36.35, lng: 127.38 };
  const share = entry + "?lng=127.38&lat=36.35&tracking=private";
  const result = parseNaverShare(share);
  assert.deepEqual(result.point, pin);
  assert.equal(result.url, entry + "?lat=36.35&lng=127.38");
  assert.deepEqual(parseNaverShare(encodeURIComponent(share)), result);
  for (const link of [
    "https://place.naver.com/cafe/12345",
    "https://m.place.naver.com/restaurant/12345/home",
    "https://pcmap.place.naver.com/place/12345/review/visitor",
    "https://map.naver.com/v5/entry/place/12345",
    entry,
  ]) {
    const item = parseNaverShare(link + "?c=127.38,36.35,15,0,dh");
    assert.equal(item.placeId, "12345");
    assert.equal(item.point, null);
    assert.equal(naverLink(item.url), item.url);
  }
  const search = "https://map.naver.com/p/search/대전 성심당/place/12345";
  const data = parseNaverShare(search);
  assert.equal(data.query, "대전 성심당");
  assert.equal(data.name, "");
  assert.equal(data.placeId, "12345");
  assert.equal(parseNaverShare(data.url).query, data.query);
  for (const link of [
    "https://map.naver.com/p?c=127,36,15,0,dh",
    "https://map.naver.com/p/search/커피?lat=36&lng=127",
    "nmap://map?lat=36&lng=127&zoom=17",
    "nmap://search?query=카페&lat=36&lng=127",
  ])
    assert.equal(parseNaverShare(link).point, null);
});

test("앱 공유는 목적지 좌표와 이름만 가져오고 출발지와 앱 스킴 원문은 남기지 않는다", () => {
  const result = parseNaverShare(naverApp(place, site));
  assert.deepEqual(result, {
    url: "",
    point: { lat: place.lat, lng: place.lng },
    name: place.name,
    address: "",
    query: place.name,
  });
  for (const action of [
    "route/car", "route/walk", "route/bicycle", "route/public", "navigation",
  ]) {
    const candidate = parseNaverShare(
      "nmap://" + action + "?slat=37&slng=126&sname=집&v1lat=37&v1lng=128" +
        "&dlat=36.35&dlng=127.38&dname=대전%20카페&appname=private",
    );
    assert.deepEqual(candidate, {
      url: "",
      name: "대전 카페",
      address: "",
      point: { lat: 36.35, lng: 127.38 },
      query: "대전 카페",
    });
  }
  assert.equal(parseNaverShare("nmap://search?query=대구%20카페").query, "대구 카페");
});

test("외부·복수·위장 링크와 잘못된 앱 목적지는 거절하고 외부 요청을 하지 않는다", (t) => {
  const fetch = t.mock.method(globalThis, "fetch", () => {
    throw new Error("파싱 중 외부 요청 금지");
  });
  for (const input of [
    short, entry, "https://map.naver.com/p/search/대전", "nmap://place?lat=36&lng=127",
  ])
    assert.ok(parseNaverShare(input));
  for (const input of [
    "",
    "임의의 메모",
    entry + "\n" + short,
    short + " https://other.invalid/",
    "https://other.invalid/?target=" + short,
    "https://fake@map.naver.com/p/place/123",
    "https://naver.me.example.com/abcd",
    "https://naver.me/abcd?redirect=%2Fevil",
    "https://naver.me:443/abcd",
    "http://naver.me/abcd",
    "https://naver.me/a",
    "https://naver.me/abcd\u202e",
    "nmap://place?lat=36&lng=127&callback=foo",
    "nmap://place?lat=35&lat=36&lng=127",
    "nmap://route/unknown?dlat=36&dlng=127",
    "nmap://route/car?slat=36&slng=127",
    "nmap://navigation?dlat=127&dlng=36",
    "nmap://place?lat=36&lng=127&name=%zz",
    "nmap://place/../place?lat=36&lng=127",
    "nmap://user@place?lat=36&lng=127",
    "https%3A%2F%2Fnaver.me%2F%ZZ",
    "a".repeat(4096) + " " + short,
  ])
    assert.equal(parseNaverShare(input), null, input.slice(0, 80));
  assert.equal(fetch.mock.callCount(), 0);
});
