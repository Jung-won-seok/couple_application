import test from "node:test";
import assert from "node:assert/strict";
import {
  splitPlaces,
  fitPlaces,
  filterPlaces,
  emptyFilters,
  nearbyDuplicate,
  located,
  ratingsFor,
  placeRegion,
  sortPlaces,
  distanceMetres,
  comparePlaceDraft,
  savedPlaceCounts,
  selectPlaceCategory,
} from "../lib/places.ts";

const cities = {
  대전: { lat: 36.35042, lng: 127.38455 },
  대구: { lat: 35.8714, lng: 128.6014 },
};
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

test("category counts follow saved rows without depending on pins, search or old filters", () => {
  const sushi = { ...sample, id: "4", category: "맛집" };
  const bar = { ...again, id: "5", category: "술집" };
  const etc = { ...noPin, id: "6", category: "기타" };
  const all = [...list, sushi, bar, etc];
  assert.deepEqual(Object.fromEntries(savedPlaceCounts(all)), {
    전체: 6,
    맛집: 1,
    카페: 2,
    디저트: 1,
    술집: 1,
    기타: 1,
  });
  const filters = {
    ...emptyFilters,
    author: "2",
    visit: "다녀왔어요",
  };
  const cafe = selectPlaceCategory(filters, "카페");
  assert.deepEqual(filterPlaces(all, "달빛", cafe), [again]);
  assert.deepEqual(filterPlaces(all, "대전", cafe), []);
  const cleared = selectPlaceCategory(cafe, "전체");
  assert.deepEqual(filterPlaces(all, "", cleared), all);
  assert.deepEqual(filterPlaces(all, "대전", cleared), [sample, sushi]);
  for (const category of ["맛집", "카페", "디저트", "술집", "기타"]) {
    const results = filterPlaces(
      all,
      "",
      selectPlaceCategory(cleared, category),
    );
    assert.equal(results.length, savedPlaceCounts(all).get(category));
    assert.ok(results.every((item) => item.category === category));
  }
  const updated = [{ ...sample, category: "맛집" }, noPin];
  assert.deepEqual(Object.fromEntries(savedPlaceCounts(updated)), {
    전체: 2,
    맛집: 1,
    디저트: 1,
  });
  assert.deepEqual(filterPlaces(updated, "", cafe), []);
  assert.equal(savedPlaceCounts([]).get("전체"), 0);
});

test("a stale edit preserves disjoint changes and resolves coupled fields together", () => {
  const draft = {
    ...sample,
    lat: 36,
    menu: "딸기",
    memo: "두 자리",
    visited_on: "2026-12-12",
  };
  const latest = {
    ...sample,
    lng: 127,
    menu: "커피",
    price: "6천원",
    visited_on: "2026-12-13",
    revisit: true,
  };
  const { mine, theirs, conflicts } = comparePlaceDraft(sample, draft, latest);
  assert.deepEqual(conflicts, ["핀 위치", "대표 메뉴", "방문 기록"]);
  assert.deepEqual(mine, { ...draft, price: "6천원" });
  assert.deepEqual(theirs, { ...latest, memo: "두 자리" });
  assert.deepEqual(comparePlaceDraft(sample, draft, draft).conflicts, []);
});

test("user-entered regions normalize city names and combine with owner, visit, menu and category", () => {
  const local = { ...again, address: " 대구광역시 중구" };
  assert.equal(placeRegion(local), "대구");
  assert.equal(
    placeRegion({ ...sample, address: "세종특별자치시 나성동" }),
    "세종",
  );
  assert.equal(placeRegion(noPin), "주소 미등록");
  const filters = {
    ...emptyFilters,
    author: "2",
    category: "카페",
    visit: "또 가고 싶어요",
  };
  assert.deepEqual(filterPlaces([sample, local, noPin], "스콘", filters), [
    local,
  ]);
  assert.deepEqual(
    filterPlaces([sample, local], "대전 스콘", filters), [],
  );
  assert.deepEqual(filterPlaces(list, "대구", emptyFilters), [again]);
});

test("all list orders are stable without mutating the pair's stored order", () => {
  const entries = Object.freeze(
    list.map((p, i) => ({ ...p, created_at: "2026-12-1" + i + "T00:00:00Z" })),
  );
  const ratings = new Map([
    ["1", "5.0"],
    ["3", "3.0"],
  ]);
  const order = (sort, point) =>
    sortPlaces(entries, sort, ratings, point).map((p) => p.id);
  assert.deepEqual(order("최근 저장순"), ["3", "2", "1"]);
  assert.deepEqual(order("이름순"), ["3", "2", "1"]);
  assert.deepEqual(order("별점 높은 순"), ["1", "3", "2"]);
  assert.deepEqual(order("최근 방문순"), ["2", "3", "1"]);
  assert.deepEqual(order("가까운 순", cities.대구), ["2", "1", "3"]);
  assert.deepEqual(order("가까운 순", cities.대전), ["1", "2", "3"]);
  assert.equal(distanceMetres(again, cities.대구), 0);
  assert.ok(distanceMetres(again, cities.대전) > 100000);
  assert.equal(distanceMetres(noPin, cities.대전), Infinity);
  assert.deepEqual(
    entries.map((p) => p.id),
    ["1", "2", "3"],
  );
});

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
  assert.deepEqual(fitPlaces([noPin]), { center: {lat:36, lng:127.8}, zoom: 6 });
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

test("independent maps preserve identity and counts at 0, 1, 100 and 500 places", () => {
  for (const n of [0,1,100,500]) {
    const entries = Array.from({length:n},(_,i)=>({
      ...[sample,again,noPin][i%3], id:String(i), created_at:"2026-01-01",
    }));
    const {wish,visited} = splitPlaces(entries);
    assert.equal(wish.length+visited.length,n);
    assert.equal(new Set([...wish,...visited]).size,n);
    assert.ok(wish.every(p=>!p.visited_on && !p.revisit));
    assert.ok(visited.every(p=>p.visited_on));
    assert.equal(savedPlaceCounts(visited).get("전체"),visited.length);
    const photoIds = new Set(visited.filter(p=>+p.id%2).map(p=>p.id));
    assert.deepEqual(filterPlaces(visited,"",{...emptyFilters,photos:true,visit:"또 가고 싶어요"},photoIds),
      visited.filter(p=>p.revisit && +p.id%2));
    assert.deepEqual(sortPlaces(visited,"오래된 방문순",new Map()).map(p=>p.visited_on),
      visited.map(p=>p.visited_on).sort());
  }
  assert.equal(ratingsFor([{place_id:"p",rating:null},{place_id:"p",rating:5}]).get("p"),"5.0");
});
