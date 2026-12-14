import test from "node:test";
import assert from "node:assert/strict";
import {
  cities,
  fitPlaces,
  filterPlaces,
  emptyFilters,
  nearbyDuplicate,
  located,
  ratingsFor,
} from "../lib/places.ts";

const sample = {
  id: "1",
  name: "달빛 정원",
  author_id: "1",
  category: "카페",
  menu: "버터 스콘",
  memo: "창가 자리",
  address: "대전 중구",
  visited_on: null,
  revisit: false,
  naver_url: "",
  ...cities.대전,
};
const again = {
  ...sample,
  id: "2",
  author_id: "2",
  ...cities.대구,
  address: "대구 중구",
  visited_on: "2026-12-13",
  revisit: true,
};
const noPin = {
  ...sample,
  id: "3",
  lat: null,
  lng: null,
  category: "디저트",
  name: "감자빵",
  menu: "빵",
  address: "",
  visited_on: "2026-12-12",
};
const list = [sample, again, noPin];

test("list and map share normalized text, owner, visit and category filters", () => {
  const search = (q, filters = {}) =>
    filterPlaces(list, q, { ...emptyFilters, ...filters });
  assert.deepEqual(search("스콘  대구"), [again]);
  assert.deepEqual(search("달빛정원", { author: "1" }), [sample]);
  assert.deepEqual(search("달빛-정원", { visit: "가고 싶어요" }), [sample]);
  assert.deepEqual(
    search("창가", { visit: "또 가고 싶어요", category: "카페", author: "2" }),
    [again],
  );
  assert.deepEqual(search("", { visit: "다녀왔어요" }), [again, noPin]);
  assert.deepEqual(search("", { visit: "다녀왔어요", category: "디저트" }), [
    noPin,
  ]);
  assert.deepEqual(filterPlaces(list, "", emptyFilters), list);
});

test("automatic map bounds ignore unlocated records and keep both cities visible", () => {
  assert.equal(located(noPin), false);
  assert.equal(located({ lat: Infinity, lng: 175 }), false);
  assert.equal(located({ lat: 0, lng: 0 }), true);
  assert.deepEqual(fitPlaces([noPin]), { center: cities.대전, zoom: 13 });
  assert.deepEqual(fitPlaces([again]), { center: cities.대구, zoom: 16 });
  const view = fitPlaces(list);
  assert.ok(view.center.lat < sample.lat && view.center.lat > again.lat);
  assert.ok(view.center.lng > sample.lng && view.center.lng < again.lng);
  assert.ok(view.zoom >= 6 && view.zoom <= 8);
});

test("nearby duplicate warning ignores self and distant branches, matches normalized names or shared links", () => {
  const item = { ...sample, name: "달빛정원 대전점", lat: sample.lat + 0.0004 };
  assert.equal(nearbyDuplicate(list, item), sample);
  assert.equal(nearbyDuplicate(list, item, sample.id), undefined);
  assert.equal(nearbyDuplicate([sample], again), undefined);
  assert.equal(nearbyDuplicate([sample], { ...item, name: "그늘" }), undefined);
  assert.equal(
    nearbyDuplicate([noPin], { ...noPin, lat: 36, lng: 127 }),
    noPin,
  );
  const naver_url = "https://naver.me/abcDEF12";
  const linked = { ...sample, naver_url };
  assert.equal(nearbyDuplicate([linked], { ...noPin, naver_url }), linked);
});

test("average uses only reviews actually left on the specific place", () => {
  const avg = ratingsFor([
    { place_id: "1", rating: 4 },
    { place_id: "2", rating: 2 },
    { place_id: "1", rating: 5 },
  ]);
  assert.equal(avg.get("1"), "4.5");
  assert.equal(avg.get("2"), "2.0");
  assert.equal(avg.has("3"), false);
});
