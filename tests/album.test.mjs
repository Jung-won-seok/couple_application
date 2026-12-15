import test from "node:test";
import assert from "node:assert/strict";
import {
  albumGroups,
  belongsToPlan,
  canRemove,
  drainCleanup,
  durationText,
  previewPath,
  recentAlbums,
} from "../lib/album.ts";
import {
  indexLinkedPlans,
  photosForPlace,
  plansForPlace,
} from "../lib/placeLinks.ts";

const first = Object.freeze({
  id: "a",
  path: "c/me/a.jpg",
  thumbnail_path: "c/me/a.thumb.jpg",
  author_id: "me",
  couple_id: "c",
  day: "2026-12-13",
  created_at: "2026-12-14T15:01:00Z",
  plan_id: "park",
  mime: "image/jpeg",
  fourcut: true,
  favorite: false,
});
const second = {
  ...first,
  id: "b",
  author_id: "you",
  day: "2026-12-14",
  created_at: "2026-12-14T14:59:59Z",
  plan_id: null,
  mime: "video/mp4",
  fourcut: false,
  favorite: true,
};
const third = {
  ...first,
  id: "c",
  day: "2026-12-15",
  created_at: "2026-12-15T00:00:00Z",
};
const all = Object.freeze([first, second, third]);
const ids = (rows) => rows.map((row) => row.id);

test("홈은 업로드 순서 대신 실제 날짜로 정렬하고 오늘까지의 앨범만 표시한다", () => {
  const plans = ["11", "12", "13", "14", "15", "16"].map((day) => ({
    id: day,
    start_day: "2026-12-" + day,
    kind: "date",
  }));
  const images = plans.map((p) => ({ ...first, id: p.id, plan_id: p.id }));
  const opt = { plans, today: "2026-12-15", linked: new Map() };
  const rows = [
    second,
    first,
    ...images,
    images[5],
    { ...first, id: "bucket", plan_id: "later" },
  ];
  plans.push({ id: "later", kind: "date", start_day: null });
  assert.deepEqual(
    recentAlbums(rows, opt).map((x) => x.planId),
    ["15", "14", "13", "12"],
  );
  assert.equal(
    recentAlbums(rows, { ...opt, today: "2026-12-16" })[0].photos,
    1,
  );
  assert.equal(recentAlbums(rows, { ...opt, today: "2026-12-10" }).length, 0);
});

test("한 사진이 여러 장소와 직접 연결을 거쳐도 데이트마다 한 번만 보인다", () => {
  const plans = [
    { id: "park", kind: "date", start_day: "2026-12-11" },
    { id: "lake", kind: "date", start_day: "2026-12-14" },
  ];
  const placePlanLinks = [
    { place_id: "shop", plan_id: "lake" },
    { place_id: "shop", plan_id: "park" },
    { place_id: "caf", plan_id: "park" },
  ];
  const placeMedia = [
    {
      place_id: "shop",
      media_id: "a",
      is_cover: true,
      created_at: "2026-12-09",
    },
    { place_id: "caf", media_id: "a", is_cover: false, created_at: "2026-12-08" },
    {
      place_id: "shop",
      media_id: "e",
      is_cover: false,
      created_at: "2026-12-12",
    },
  ];
  const linked = indexLinkedPlans(placeMedia, placePlanLinks);
  const media = [
    first,
    { ...first, id: "e", plan_id: null },
    third,
    { ...first, id: "d" },
    { ...second, plan_id: "park" },
  ];
  const space = { plans, placePlanLinks, placeMedia, media };
  const cards = recentAlbums(media, { plans, today: "2026-12-15", linked });
  assert.deepEqual(
    cards.map((x) => [x.planId, x.photos, x.videos, x.coverIds]),
    [
      ["lake", 2, 0, ["a", "e"]],
      ["park", 4, 1, ["a", "e", "c"]],
    ],
  );
  assert.deepEqual(ids(photosForPlace(space, "shop")), ["a", "e"]);
  assert.deepEqual(ids(plansForPlace(space, "shop")), ["lake", "park"]);
  assert.deepEqual(
    ids(albumGroups(media, "전체", "최신순", "lake", linked).scope),
    ["a", "e"],
  );
  const byDate = albumGroups(media, "데이트별", "최신순", undefined, linked);
  assert.equal(byDate.groups.get("park").length, 5);
  assert.equal(byDate.groups.get("lake").length, 2);
  assert.equal(byDate.records.length, 5);
  assert.equal(belongsToPlan(media[1], null, linked), false);
  assert.equal(belongsToPlan(first, "park", indexLinkedPlans([], [])), true);
  assert.equal(belongsToPlan(media[1], null, indexLinkedPlans([], [])), true);
  assert.equal(media[1].plan_id, null);
});

test("최근 추억은 파일 개수에 관계없이 데이트별로 묶고 사진을 우선 표지로 선택", () => {
  const parkClip = { ...second, id: "clip", plan_id: "park" };
  const otherClip = { ...second, id: "other", plan_id: "beach" };
  const rows = Object.freeze([parkClip, second, third, otherClip, first]);
  assert.deepEqual(recentAlbums(rows), [
    { planId: "park", coverId: "c", photos: 2, videos: 1 },
    { planId: "beach", coverId: "other", photos: 0, videos: 1 },
    { planId: null, coverId: "b", photos: 0, videos: 1 },
  ]);
  assert.deepEqual(recentAlbums([]), []);
  assert.equal(previewPath(otherClip), second.thumbnail_path);
  assert.equal(previewPath({ ...otherClip, thumbnail_path: null }), null);
});

test("여러 페이지에 걸친 데이트도 전체 수를 집계하고 미연결 항목은 별도 표시", () => {
  const photos = Array.from({ length: 1107 }, (_, i) => ({
    ...first,
    id: String(i),
  }));
  const dates = ["a", "b", "c", "d"].map((id) => ({
    ...first,
    id,
    plan_id: id,
  }));
  const cards = recentAlbums([second, ...photos, ...dates, third]);
  assert.deepEqual(
    cards.map((card) => card.planId),
    ["park", "a", "b", "c", null],
  );
  assert.equal(cards[0].photos, 1108);
  assert.equal(cards[0].coverId, "0");
  assert.equal(cards.at(-1).videos, 1);
});

test("데이트 카드에서 연 앨범은 같은 날 다른 데이트와 미연결 파일을 섞지 않음", () => {
  const clip = { ...second, id: "clip", plan_id: "park" };
  const photos = [
    first,
    { ...first, id: "other", plan_id: "beach" },
    second,
    third,
    clip,
  ];
  const scoped = albumGroups(photos, "전체", "최신순", "park");
  assert.deepEqual(ids(scoped.records), ["c", "clip", "a"]);
  assert.deepEqual(ids(albumGroups(photos, "전체", "최신순", null).records), [
    "b",
  ]);
  const filtered = albumGroups(photos, "동영상", "최신순", "park");
  assert.deepEqual(ids(filtered.records), ["clip"]);
  assert.equal(filtered.scope.length, 3);
  assert.equal(albumGroups(photos, "전체", "최신순").records.length, 5);
});

test("album dates, Seoul registration days and date-plan order match the viewer", () => {
  assert.deepEqual(ids(albumGroups(all, "전체", "최신순").records), [
    "c",
    "b",
    "a",
  ]);
  assert.deepEqual(ids(albumGroups(all, "전체", "오래된 순").records), [
    "a",
    "b",
    "c",
  ]);
  const registered = albumGroups(all, "전체", "등록순");
  assert.deepEqual([...registered.groups.keys()], ["2026-12-15", "2026-12-14"]);
  assert.deepEqual(ids(registered.groups.get("2026-12-15")), ["c", "a"]);
  const plans = albumGroups(all, "데이트별", "최신순");
  assert.deepEqual(ids(plans.records), ["c", "a", "b"]);
  assert.deepEqual(ids(plans.groups.get("unlinked")), ["b"]);
  assert.deepEqual(ids(all), ["a", "b", "c"]);
});
test("album filters and the current user's deletable items stay distinct", () => {
  for (const [filter, expected] of [
    ["사진", ["c", "a"]],
    ["동영상", ["b"]],
    ["인생네컷", ["c", "a"]],
    ["즐겨찾기", ["b"]],
  ]) {
    assert.deepEqual(ids(albumGroups(all, filter, "최신순").records), expected);
  }
  assert.equal(canRemove(first, "me", null), true);
  assert.equal(canRemove(first, "you", null), false);
  for (const cover of [first.path, first.thumbnail_path])
    assert.equal(canRemove(first, "me", cover), false);
});
test("an album with more than 1,000 records retains every item and uses deterministic ties", () => {
  const many = Array.from({ length: 1107 }, (_, i) => ({
    ...first,
    id: String(i).padStart(4, "0"),
  }));
  assert.deepEqual(
    ids(albumGroups(many, "전체", "최신순").records),
    ids(many).reverse(),
  );
});
test("short videos, missing metadata and long durations", () => {
  for (const bad of [null, NaN, -1, Infinity, 0])
    assert.equal(durationText(bad), "");
  assert.equal(durationText(0.2), "00:01");
  assert.equal(durationText(69.7), "01:09");
  assert.equal(durationText(3601), "1:00:01");
});
test("invalid cleanup batches cannot delete any files", async () => {
  for (const bad of [
    { author_id: "you" },
    { path: "c/you/file" },
    { thumbnail_path: "c/me/../you/file" },
    { couple_id: "elsewhere" },
  ]) {
    let writes = 0;
    const ok = await drainCleanup(
      "me",
      async () => [first, { ...first, ...bad }],
      async () => {
        writes++;
      },
      async () => {
        writes++;
        return [];
      },
    );
    assert.equal(ok, false);
    assert.equal(writes, 0);
  }
});
test("a failed cleanup or missing ACK is retried without touching other files", async () => {
  let queue = [first],
    attempt = 0,
    acks = 0;
  const stored = new Set([
    first.path,
    first.thumbnail_path,
    "c/you/stay.jpg",
    "c/me/other.jpg",
  ]);
  const run = () =>
    drainCleanup(
      "me",
      async () => queue,
      async (paths) => {
        assert.deepEqual(paths, [first.path, first.thumbnail_path]);
        stored.delete(paths[0]);
        if (++attempt === 1) throw new Error("disconnected");
        stored.delete(paths[1]);
      },
      async (keys) => {
        assert.deepEqual(keys, ["a"]);
        if (++acks === 1) return [];
        queue = [];
        return keys;
      },
    );
  assert.equal(await run(), false);
  assert.equal(acks, 0);
  assert.equal(await run(), false);
  assert.equal(await run(), true);
  assert.equal(attempt, 3);
  assert.deepEqual([...stored], ["c/you/stay.jpg", "c/me/other.jpg"]);
});
