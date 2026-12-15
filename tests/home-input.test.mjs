import assert from "node:assert/strict";
import test from "node:test";
import { HOME_INPUT_MAX_LENGTH, parseHomeInput } from "../lib/homeInput.ts";

const road = "가상시 예시구 별빛로 123";
const destination = "nmap://place?lat=36&lng=127";
const point = { lat: 36, lng: 127 };

test("road and parcel numbers survive cleanup, including mountains and subdivisions", () => {
  for (const [input, query] of [
    ["  가상시\t 예시구   별빛로123  ", road],
    ["도로명주소: (12345) 가상시 예시구 별빛로 １２３", road],
    ["주소:가상시 예시구 별빛로 123", road],
    ["대한민국 가상시 예시구 별빛로 3번길 4 - 7", "가상시 예시구 별빛로3번길 4-7"],
    ["세종특별자치시 예시로 지하 12", "세종특별자치시 예시로 지하 12"],
    ["지번 가상시 예시구 하늘제1동 123-4번지", "가상시 예시구 하늘제1동 123-4"],
    ["가상시 예시구 하늘3가 23", "가상시 예시구 하늘3가 23"],
    ["경북 예시군 가상면 별빛리 산12-3", "경북 예시군 가상면 별빛리 산 12-3"],
    ["제주특별자치도 가상시 예시읍 별빛리 5", "제주특별자치도 가상시 예시읍 별빛리 5"],
  ]) {
    const parsed = parseHomeInput(input);
    assert.deepEqual(parsed, { kind: "address", query });
    assert.deepEqual(parseHomeInput(query), parsed);
  }
});

test("only the public address leaves a pasted share, including building and private tails", () => {
  for (const input of [
    `[네이버 지도]\n행복아파트\n${road}, 101동 1203호\nhttps://naver.me/XXXXXXXX`,
    `행복아파트 ${road} 101동 1203호`,
    `행복아파트 (${road})`,
    `${road} (행복아파트, 101동 1203호) 공동현관 #0000`,
    `${road} 101-1203 비밀번호 0000 / 010-0000-0000`,
    `${road}\n메모: 어제 만난 곳\nhttps://naver.me/abcDEFGH\n집 비번 0000`,
    `[네이버지도]\n${road}\nhttps://map.naver.com/p/entry/place/1`,
    `nmap://search?query=${encodeURIComponent(road + " 101동 1203호")}`,
    `https://map.naver.com/p/search/${encodeURIComponent(road + ", 101동 1203호")}`,
    `${road}\n${road}`,
  ]) assert.deepEqual(parseHomeInput(input), { kind: "address", query: road });
});

test("strict building-only search strips units and keeps geographical hints", () => {
  for (const [input, query] of [
    ["행복아파트", "행복아파트"],
    ["[네이버 지도]\n행복아파트\nhttps://naver.me/XXXXXXXX", "행복아파트"],
    ["가상시 예시구 행복 아파트 101동 1203호", "가상시 예시구 행복아파트"],
    ["하늘오피스텔 1103호", "하늘오피스텔"],
    ["하늘빌딩, 지하 1층", "하늘빌딩"],
    ["별빛아파트 2단지 102동", "별빛아파트2단지"],
    ["가상시 별빛타워 (비번 0000)", "가상시 별빛타워"],
    ["서울시청", "서울시청"],
  ]) {
    const parsed = parseHomeInput(input);
    assert.deepEqual(parsed, { kind: "building", query });
    assert.deepEqual(parseHomeInput(query), parsed);
  }
});

test("ambiguous text and private fragments prompt review with no external term", () => {
  for (const input of [
    "101동 1203호",
    "가상시 예시구 하늘동 101동 1203호",
    "가상시 예시구 하늘동 101-1203",
    "하늘동 101 동 1203 호",
    "행복아파트1동 1234",
    "행복아파트 가동 1203",
    "공동현관 비밀번호 0000",
    "공동현관번호가 1234",
    "친구 집 행복아파트",
    "010-0000-0000",
    "메모아파트",
    "행복101동아파트",
    "개인 메모\n별빛아파트",
    "사적인 이야기",
    `${road}\n가상시 예시구 하늘동 1-2`,
    `${road}, 가상시 예시구 하늘동 1-2`,
    `가상시 예시구 하늘동 101-1203\n${destination}`,
  ]) {
    const parsed = parseHomeInput(input);
    assert.equal(parsed.kind, "review");
    assert.equal(parsed.query, "");
    assert.equal(parsed.point, undefined);
  }
});

test("review suggests only a known building name, never the accompanying notes", () => {
  const parsed = parseHomeInput("행복아파트\n비밀번호 0000\n메모: 어제 만난 집");
  assert.equal(parsed.kind, "review");
  assert.equal(parsed.query, "행복아파트");
  assert.equal(parseHomeInput(parsed.query).kind, "building");
});

test("only a single explicit destination is a pin, preserving simultaneous addresses for conflict checks", () => {
  for (const link of [
    destination,
    encodeURIComponent(destination),
    "nmap://route/walk?slat=35&slng=128&v1lat=37&v1lng=129&dlat=36&dlng=127",
    "https://map.naver.com/p/entry/place/1?lat=36&lng=127&c=10,20,16",
  ]) assert.deepEqual(parseHomeInput(link), { kind: "point", query: "", point });
  assert.deepEqual(parseHomeInput(`${road} 101동\n${destination}`), {
    kind: "address",
    query: road,
    point,
  });
});

test("a short URL, place ID or map center alone is never geocoded or saved", () => {
  for (const link of [
    "https://naver.me/XXXXXXXX",
    "https://map.naver.com/p/entry/place/123",
    "https://m.place.naver.com/place/123/home",
    "https://map.naver.com/p?c=127,36,18",
    "nmap://map?lat=36&lng=127",
    "https://map.naver.com/p/entry/place/1?lat=127&lng=36",
  ]) {
    const parsed = parseHomeInput(link);
    assert.equal(parsed.kind, "manual");
    assert.equal(parsed.query, "");
    assert.equal(parsed.point, undefined);
  }
});

test("invalid links, multiple links, unsafe text and malformed coordinates fail closed", () => {
  for (const input of [
    "", "  ", "가".repeat(HOME_INPUT_MAX_LENGTH + 1), `${road}\0`,
    `${road}\nhttps://example.org/map`,
    `${road}\nhttps://naver.me.evil.invalid/XXXXXXXX`,
    `${road}\nhttps://user@naver.me/XXXXXXXX`,
    `${road}\nhttp://naver.me/XXXXXXXX`,
    "https://naver.me/XXXXXXXX?redirect=invalid",
    "javascript:alert(1)",
    `${destination}\nhttps://naver.me/XXXXXXXX`,
    `${destination}&lng=128`,
    "nmap://place?lat=127&lng=36",
    "nmap://route/car?slat=36&slng=127",
    "nmap://place?lat=9999999&lng=1234567",
  ]) {
    const parsed = parseHomeInput(input);
    assert.equal(parsed.kind, "invalid");
    assert.equal(parsed.query, "");
    assert.equal(parsed.point, undefined);
  }
});
