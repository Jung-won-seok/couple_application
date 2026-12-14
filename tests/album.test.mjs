import test from "node:test";
import assert from "node:assert/strict";
import {
  albumGroups,
  canRemove,
  drainCleanup,
  durationText,
} from "../lib/album.ts";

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
