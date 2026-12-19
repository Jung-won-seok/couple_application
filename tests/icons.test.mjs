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

test("local photo installer never reuses a previous icon or sends the image", async () => {
  const { runInNewContext } = await import("node:vm");
  const code = await readFile("public/photo-icon.js", "utf8");
  const html = await readFile("public/photo-icon.html", "utf8");
  assert.match(html, /default-src 'none'/);
  assert.match(html, /manifest-src 'self'/);
  const nodes = {
    file: {},
    preview: {},
    choose: {},
    steps: { hidden: true },
    status: {},
  };
  let active, exit, destination;
  const links = new Set();
  const env = {
    navigator: { standalone: false },
    location: {
      search: "?lang=ru",
      replace: (url) => {
        destination = url;
      },
    },
    URLSearchParams,
    matchMedia: () => ({ matches: false }),
    URL: {
      createObjectURL(file) {
        active = file;
        return "blob:test";
      },
      revokeObjectURL() {
        active = null;
      },
    },
    window: {
      addEventListener(event, fn) {
        if (event === "pagehide") exit = fn;
      },
    },
    document: {
      documentElement: {},
      getElementById: (id) => nodes[id],
      head: { append: (link) => links.add(link) },
      createElement(tag) {
        if (tag === "link")
          return {
            sizes: {},
            remove() {
              links.delete(this);
            },
            removeAttribute(name) {
              delete this[name];
            },
          };
        assert.equal(tag, "canvas");
        return {
          getContext: () => ({ fillRect() {}, drawImage() {} }),
          toDataURL() {
            assert.equal(this.width, 180);
            assert.equal(this.height, 180);
            return "data:image/png;base64,TEST";
          },
        };
      },
    },
    Image: class {
      async decode() {
        if (!active) throw Error();
      }
    },
  };
  runInNewContext(code, env);
  assert.equal(env.document.documentElement.lang, "ru");
  const choose = async (buffer) => {
    nodes.file.files = [new Blob([buffer])];
    await nodes.file.onchange();
    assert.equal(active, null);
  };
  const valid = await readFile("public/apple-touch-icon.png");
  await choose(valid);
  assert.equal(links.size, 1);
  assert.equal([...links][0].href, nodes.preview.src);
  assert.equal(nodes.steps.hidden, false);
  const wrongSize = Buffer.from(valid);
  wrongSize.writeUInt32BE(4096, 16);
  for (const invalid of [wrongSize, Buffer.from("invalid")]) {
    await choose(invalid);
    assert.equal(links.size, 0);
    assert.equal(nodes.steps.hidden, true);
    assert.equal(nodes.preview.src, "/apple-touch-icon.png");
    await choose(valid);
  }
  exit();
  assert.equal(links.size, 0);
  assert.equal(nodes.steps.hidden, true);
  env.navigator.standalone = true;
  runInNewContext(code, env);
  assert.equal(destination, "/");
});
