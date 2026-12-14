import { test } from "node:test";
import assert from "node:assert/strict";
import {
  measure,
  origin,
  swipeAction,
  zoomPhoto,
} from "../lib/mediaGesture.ts";

test("사진 확대 시 손가락이 놓인 위치를 기준으로 확대하고 이동한다", () => {
  const area = { width: 300, height: 400, aspect: 0.75 };
  const start = measure({ x: 10, y: 40 }, { x: 90, y: 40 });
  const end = measure({ x: -20, y: 20 }, { x: 140, y: 20 });
  const zoom = zoomPhoto(
    origin,
    start,
    end,
    end.distance / start.distance,
    area,
  );
  assert.deepEqual(zoom, { x: -40, y: -60, scale: 2 });
  const pan = zoomPhoto(zoom, end, start, 2, area);
  assert.deepEqual(pan, { x: -50, y: -40, scale: 2 });
  assert.deepEqual(zoomPhoto(pan, start, start, 0.4, area), origin);
});

test("가로 사진은 원본 비율을 유지하고 영역을 벗어나지 않는다", () => {
  const area = { width: 300, height: 600, aspect: 2 };
  const p = zoomPhoto(origin, origin, { x: 300, y: 500 }, 2, area);
  assert.deepEqual(p, { x: 150, y: 0, scale: 2 });
  assert.equal(zoomPhoto(p, origin, origin, 10, area).scale, 5);
  assert.equal(measure(origin, origin).distance, 1);
});

test("가벼운 터치와 대각선 이동은 상세 화면을 닫거나 넘기지 않는다", () => {
  assert.equal(swipeAction(4, 9), null);
  assert.equal(swipeAction(80, 80), null);
  assert.equal(swipeAction(-100, 10), "next");
  assert.equal(swipeAction(95, -10), "previous");
  assert.equal(swipeAction(10, 110), "close");
  assert.equal(swipeAction(10, -110), null);
});
