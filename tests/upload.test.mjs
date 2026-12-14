import test from "node:test";
import assert from "node:assert/strict";
import { mediaType, fileKey, publishMedia, runQueue } from "../lib/upload.ts";
import { captureDay } from "../lib/uploadDate.ts";

const makeFile = (name, type, bytes = "test") =>
  new File([bytes], name, { type, lastModified: Date.parse("2026-11-26T16:00:00Z") });

test("보관함과 카메라 형식, 빈 파일과 용량 제한, 재선택 중복 키", () => {
  for (const [ext, mime] of Object.entries({
    JPG: "image/jpeg", jpeg: "image/jpeg", png: "image/png", HEIC: "image/heic",
    heif: "image/heif", webp: "image/webp", gif: "image/gif", MP4: "video/mp4",
    MOV: "video/quicktime", webm: "video/webm", m4v: "video/x-m4v",
  })) {
    const file = makeFile("sample." + ext, "");
    assert.equal(mediaType(file).mime, mime);
    assert.equal(fileKey(file), fileKey(makeFile(file.name, "")));
  }
  assert.equal(mediaType(makeFile("sample.mov", "video/mov")).mime, "video/quicktime");
  assert.throws(() => mediaType(makeFile("fake.png", "text/plain")), /지원하지/);
  assert.throws(() => mediaType(makeFile("empty.jpg", "image/jpeg", "")), /비어/);
  const limit = { name: "movie.mp4", size: 52428800, type: "video/mp4" };
  assert.doesNotThrow(() => mediaType(limit));
  assert.throws(() => mediaType({ ...limit, size: limit.size + 1 }), /50MB/);
});

test("촬영 날짜는 EXIF DateTimeOriginal과 UTC 오프셋으로 계산", async () => {
  const exif = Buffer.alloc(96);
  exif.write("II");
  exif.writeUInt16LE(42, 2);
  exif.writeUInt32LE(8, 4);
  exif.writeUInt16LE(1, 8);
  exif.writeUInt16LE(0x8769, 10);
  exif.writeUInt32LE(26, 18);
  exif.writeUInt16LE(2, 26);
  function tag(p, id, start, text) {
    exif.writeUInt16LE(id, p);
    exif.writeUInt16LE(2, p + 2);
    exif.writeUInt32LE(text.length + 1, p + 4);
    exif.writeUInt32LE(start, p + 8);
    exif.write(text, start);
  }
  tag(28, 0x9003, 56, "2025:05:04 20:17:32");
  tag(40, 0x9011, 80, "+00:00");
  const file = makeFile("date.jpg", "image/jpeg", exif);
  assert.equal(await captureDay(file, file.type, "2020-01-01"), "2025-05-05");
});

test("MOV의 mdat 뒤에 위치한 mvhd를 읽고 메타데이터 손상 시 수정일로 대체", async () => {
  const movie = Buffer.alloc(32);
  movie.writeUInt32BE(8, 0);
  movie.write("mdat", 4);
  movie.writeUInt32BE(24, 8);
  movie.write("moov", 12);
  movie.writeUInt32BE(16, 16);
  movie.write("mvhd", 20);
  movie.writeUInt32BE(Date.parse("2025-01-31T16:01:00Z") / 1000 + 2082844800, 28);
  const fromMovie = bytes => captureDay(makeFile("date.mov", "video/quicktime", bytes), "video/quicktime", "2020-01-01");
  assert.equal(await fromMovie(movie), "2025-02-01");
  assert.equal(await fromMovie(movie.subarray(0, 15)), "2026-11-27");
  const undated = new File(["x"], "image.heic", { lastModified: 0 });
  assert.equal(await captureDay(undated, "image/heic", "2026-12-15"), "2026-12-15");
});

const source = {
  id: "asset", path: "pair/author/asset.mov",
  mime: "video/quicktime", file: makeFile("movie.mov", "video/quicktime"),
};
const preview = { blob: new Blob(["jpg"]), width: 320, height: 480, duration: 5.5 };
const details = {
  couple_id: "pair", plan_id: "trip", day: "2026-11-27", caption: "산책",
  fourcut: false, favorite: true,
};

test("원본과 썸네일을 순서대로 저장한 뒤 날짜와 설명, 즐겨찾기, 재생 시간을 함께 등록", async () => {
  const requests = [], rows = [], progress = [];
  const transport = {
    async put(path, file, mime, signal, report) {
      requests.push([path, file, mime]);
      report?.(42);
    },
    async register(row) { rows.push(row); },
  };
  await publishMedia(source, preview, details, transport, new AbortController().signal, p => progress.push(p));
  assert.deepEqual(requests, [
    [source.path, source.file, source.mime],
    ["pair/author/asset.thumb.jpg", preview.blob, "image/jpeg"],
  ]);
  assert.ok(progress.includes("원본 전송 42%"));
  assert.deepEqual(rows, [{
    ...details, id: source.id, mime: source.mime, path: source.path,
    file_size: source.file.size, thumbnail_path: "pair/author/asset.thumb.jpg",
    width: 320, height: 480, duration: 5.5,
  }]);
});

test("미리보기 생성에 실패해도 재시도 가능한 원본을 등록", async () => {
  const transport = {
    async put(path) { assert.equal(path, source.path); },
    async register(row) {
      assert.equal(row.thumbnail_path, null);
      assert.equal(row.duration, null);
    },
  };
  await publishMedia(source, undefined, details, transport, new AbortController().signal, () => {});
});

test("전송 중 취소하면 메타데이터와 다음 항목을 보내지 않음", async () => {
  const controller = new AbortController();
  let calls = 0;
  const transport = {
    async put() { calls++; controller.abort(); },
    async register() { assert.fail("취소된 파일을 등록함"); },
  };
  const completed = await runQueue([source, source], controller.signal, item =>
    publishMedia(item, preview, details, transport, controller.signal, () => {}), assert.fail);
  assert.equal(calls, 1);
  assert.equal(completed.size, 0);
});

test("혼합 업로드 도중 실패해도 다음 파일은 완료하고 같은 ID로 실패한 건만 재시도", async () => {
  const items = [1, 2, 3].map(n => n === 2 ? source : {
    ...source, id: "photo" + n, mime: "image/jpeg",
    path: "pair/author/photo" + n + ".jpg", file: makeFile(n + ".jpg", "image/jpeg"),
  });
  const inserted = [], failed = [], attempts = [];
  const signal = new AbortController().signal;
  const send = item => publishMedia(item, preview, details, {
    async put(path) {
      attempts.push(path);
      if (attempts.length === 4) throw Error("connection lost");
    },
    async register(row) { inserted.push(row.id); },
  }, signal, () => {});
  const completed = await runQueue(items, signal, send, job => failed.push(job));
  assert.equal(completed.size, 2);
  assert.deepEqual(failed, [source]);
  await runQueue(failed, signal, send, assert.fail);
  assert.deepEqual(inserted, ["photo1", "photo3", "asset"]);
  assert.equal(attempts[2], attempts[6]);
  assert.equal(attempts[3], attempts[7]);
});
