import test from "node:test";
import assert from "node:assert/strict";
import { resolveObjectURL } from "node:buffer";
import { makeThumbnail } from "../lib/thumbnail.ts";

// A deterministic decoder and canvas for Node. No user media, browser codecs
// or requests are needed to exercise seeking, output, failure and disposal.
function decoder(t, { duration = 4, frames = [170], fail, stall } = {}) {
  const history = { seeks: [], draws: [], releases: 0 };
  const media = new (class extends EventTarget {
    naturalWidth = 4032;
    naturalHeight = 3024;
    videoWidth = 1080;
    videoHeight = 1920;
    duration = duration;
    readyState = 0;
    time = 0;
    get currentTime() {
      return this.time;
    }
    set currentTime(next) {
      this.time = next;
      history.seeks.push(next);
      this.readyState = 2;
      this.dispatchEvent(new Event("seeked"));
    }
    set src(value) {
      history.src = value;
      if (stall) return;
      this.readyState = 2;
      this.dispatchEvent(
        new Event(fail ? "error" : this.muted ? "loadedmetadata" : "load"),
      );
    }
    load() {}
    removeAttribute(name) {
      if (name === "src") history.releases++;
    }
  })();
  const canvas = {
    getContext: () => ({
      fillRect() {},
      drawImage(_, x, y, w, h) {
        history.draws.push([x, y, w, h]);
      },
      getImageData() {
        const value = frames[history.draws.length - 1] ?? 0;
        return { data: new Uint8ClampedArray([value, value, value, 255]) };
      },
    }),
    toBlob(callback, type) {
      callback(new Blob(["image"], { type }));
    },
  };
  const previous = globalThis.document;
  globalThis.document = {
    createElement: (tag) => (tag === "canvas" ? canvas : media),
  };
  t.after(() => {
    if (previous === undefined) delete globalThis.document;
    else globalThis.document = previous;
  });
  return { history, canvas, media };
}

test("사진은 비율을 유지한 JPEG로 만들고 원본 파일과 해상도 정보를 보존한다", async (t) => {
  const { history, canvas } = decoder(t);
  const file = new Blob(["photo"]);
  const thumb = await makeThumbnail(file, "image/heic");
  assert.deepEqual(history.draws, [[0, 0, 600, 450]]);
  assert.deepEqual(
    [thumb.width, thumb.height, thumb.duration],
    [4032, 3024, null],
  );
  assert.equal(thumb.blob.type, "image/jpeg");
  assert.equal(await file.text(), "photo");
  assert.equal(resolveObjectURL(history.src), undefined);
  assert.equal(canvas.width + canvas.height, 0);
});

test("짧은 세로 영상을 재생하지 않고 검은 장면 다음에 있는 프레임을 고른다", async (t) => {
  const { history, media } = decoder(t, { duration: 0.12, frames: [0, 130] });
  const thumb = await makeThumbnail(new Blob(["clip"]), "video/quicktime");
  assert.equal(thumb.duration, 0.12);
  assert.deepEqual(history.seeks, [0.024, 0.06]);
  assert.deepEqual(history.draws[1], [0, 0, 338, 600]);
  assert.equal(media.playsInline && media.muted, true);
  assert.equal(history.releases, 1);
});

test("탐색 직후 이전 검은 프레임이 남으면 새 장면을 기다려 다시 캡처한다", async (t) => {
  const { media, history } = decoder(t, { duration: 6, frames: [0, 170] });
  let cancelled;
  media.requestVideoFrameCallback = (callback) => {
    queueMicrotask(() => callback(1, {}));
    return 42;
  };
  media.cancelVideoFrameCallback = (handle) => {
    cancelled = handle;
  };
  const thumb = await makeThumbnail(new Blob(["clip"]), "video/webm");
  assert.deepEqual(history.seeks, [1]);
  assert.equal(history.draws.length, 2);
  assert.equal(thumb.duration, 6);
  assert.equal(cancelled, 42);
  assert.equal(history.releases, 1);
});

test("서명 URL은 익명 CORS로 읽으며 작은 영상은 확대하지 않는다", async (t) => {
  const { media, history } = decoder(t, { duration: Infinity });
  media.videoWidth = 128;
  media.videoHeight = 96;
  const url = "https://example.invalid/private/file";
  const thumb = await makeThumbnail(url, "video/webm");
  assert.equal(thumb.duration, null);
  assert.equal(media.crossOrigin, "anonymous");
  assert.equal(history.src, url);
  assert.deepEqual(history.draws, [[0, 0, 128, 96]]);
});

test("모든 장면이 검으면 세 번만 탐색한 뒤 대체 타일로 넘긴다", async (t) => {
  const { history } = decoder(t, { frames: [0, 0, 0] });
  await assert.rejects(makeThumbnail(new Blob(), "video/mp4"), /미리보기/);
  assert.equal(history.seeks.length, 3);
  assert.equal(history.releases, 1);
});

test("지원하지 않는 형식의 디코딩 실패 시 원본 URL을 해제한다", async (t) => {
  const { history } = decoder(t, { fail: true });
  await assert.rejects(
    makeThumbnail(new Blob(), "video/quicktime"),
    /미리보기/,
  );
  assert.equal(resolveObjectURL(history.src), undefined);
  assert.equal(history.releases, 1);
});

test("취소하면 읽기 중인 파일도 즉시 해제한다", async (t) => {
  const { history } = decoder(t, { stall: true });
  const abort = new AbortController();
  const pending = makeThumbnail(new Blob(), "video/mp4", abort.signal);
  abort.abort();
  await assert.rejects(pending, { name: "AbortError" });
  assert.equal(resolveObjectURL(history.src), undefined);
  assert.equal(history.releases, 1);
});

test("디코더가 응답하지 않아도 나머지 업로드를 막지 않는다", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { history } = decoder(t, { stall: true });
  const pending = makeThumbnail(new Blob(), "image/heif");
  t.mock.timers.tick(8000);
  await assert.rejects(pending, { name: "TimeoutError" });
  assert.equal(history.releases, 1);
});
