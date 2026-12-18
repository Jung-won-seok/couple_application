import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import {
  themes,
  themePath,
  installPath,
  gesture,
  transform,
  initial,
  geometry,
} from "../lib/appIcons.ts";
import { art } from "../scripts/icon-art.mjs";
import sharp from "sharp";

test("only 12 public themes have installation URLs, independent of account and media", () => {
  assert.equal(new Set(themes.map((t) => t[0])).size, 12);
  for (const [id, ko, ru] of themes) {
    assert.ok(ko && ru);
    for (const lang of ["ko", "ru"])
      assert.match(
        installPath(id, lang),
        /^\/icon-themes\/v\d+\/[a-z]+\/(ko|ru)\.html$/,
      );
  }
  for (const invalid of ["photo", "../profile", "?user=", ""])
    assert.throws(() => themePath(invalid));
});
test("all icon sources are distinct and opaque at small sizes", async () => {
  const hashes = new Set();
  for (const [id] of themes) {
    const svg =
      id === "default"
        ? await readFile("scripts/app-icon.svg")
        : Buffer.from(art(id));
    const pixels = await sharp(svg).resize(60).ensureAlpha().raw().toBuffer();
    assert.ok(pixels.every((v, i) => i % 4 !== 3 || v === 255));
    hashes.add(pixels.toString("base64"));
  }
  assert.equal(hashes.size, 12);
});
test("an entire vertical strip fits without stretching and rotations swap axes", () => {
  const fit = geometry({ ...initial, zoom: 0 }, 300, 1500);
  assert.ok(Math.abs(fit.scale * 1500 - 1) < 1e-10);
  assert.equal(fit.zoom, 0.2);
  for (const turn of [0, 1, 2, 3]) {
    const { x, y } = geometry({ ...initial, turn, x: 99, y: -99 }, 300, 1500);
    assert.equal(Math.abs(x), turn % 2 ? 2 : 0);
    assert.equal(Math.abs(y), turn % 2 ? 0 : 2);
  }
});
test("pinch retains the anchored pixel, drag and zoom are clamped", () => {
  const p = gesture([
    { x: 0, y: 0 },
    { x: 0.4, y: 0 },
  ]);
  const q = gesture([
    { x: -0.2, y: 0 },
    { x: 0.6, y: 0 },
  ]);
  const result = transform(initial, 400, 400, p, q, q.distance / p.distance);
  assert.equal(result.zoom, 2);
  assert.ok(Math.abs(result.x + 0.2) < 1e-6);
  const moved = transform(result, 400, 400, p, { x: 5, y: -5 }, 12);
  assert.deepEqual([moved.zoom, moved.x, moved.y], [6, 2.5, -2.5]);
});
