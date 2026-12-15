import test from "node:test";
import assert from "node:assert/strict";
import {
  clusterPins,
  demoOffset,
  demoPixel,
  level,
  sameView,
  validPoint,
} from "../lib/mapGeometry.ts";
import { mountNaver } from "../lib/mapNaver.ts";

const center = { lat: 36.35042, lng: 127.38455 };

test("모의 지도 픽셀 이동과 좌표 변환은 모든 줌 단계에서 서로 일치한다", () => {
  for (const zoom of [6, 10, 13, 16, 21]) {
    const view = { center, zoom };
    const initial = demoPixel(center, zoom);
    const next = demoOffset(view, 120, -70);
    const result = demoPixel(next, zoom);
    assert.ok(validPoint(next));
    assert.ok(Math.abs(result.x - initial.x - 120) < 1e-6);
    assert.ok(Math.abs(result.y - initial.y + 70) < 1e-6);
    assert.ok(
      sameView(view, {
        center: demoOffset({ center: next, zoom }, -120, 70),
        zoom,
      }),
    );
  }
  assert.equal(level(80), 21);
  assert.equal(level(-4), 6);
  assert.ok(!validPoint({ lat: null, lng: 127 }));
  assert.ok(!validPoint({ lat: 36, lng: Infinity }));
});

test("같은 위치와 격자 경계의 인접 핀을 묶고 선택 장소를 우선 표시한다", () => {
  const places = [
    { id: "a", lat: 25, lng: 42 },
    { id: "b", lat: 26, lng: 48 },
    { id: "c", lat: 26, lng: 48 },
    { id: "d", lat: 27, lng: 112 },
    { id: "none", lat: null, lng: null },
    { id: "outside", lat: 12, lng: -175 },
  ];
  const project = ({ lat, lng }) => ({ x: lng, y: lat });
  const grouped = clusterPins(places, project, 200, 300, "b");
  assert.deepEqual(
    grouped.map((g) => g.items.map((p) => p.id)),
    [["b", "a", "c"], ["d"]],
  );
  assert.equal(grouped[0].x, 48);
  assert.equal(places[0].id, "a");
  assert.equal(
    clusterPins(
      places.slice(0, 3),
      (p) => ({ x: (p.lng - 40) * 12, y: 150 }),
      200,
      300,
    ).length,
    2,
  );
});

test("네이버 SDK는 두 지도에서 한 번만 불러오고 이동, 클릭, 크기 변경 및 이벤트 해제를 분리한다", async (t) => {
  const scripts = [],
    maps = [];
  let previousAuthCalled = 0;
  const previous = () => previousAuthCalled++;
  const win = (globalThis.window = {
    setTimeout,
    clearTimeout,
    navermap_authFailure: previous,
  });
  globalThis.document = {
    createElement: () => ({ remove() {} }),
    head: {
      appendChild(script) {
        scripts.push(script);
      },
    },
  };
  t.after(() => {
    delete globalThis.window;
    delete globalThis.document;
  });
  class Coord {
    constructor(lat, lng) {
      this.lat = () => lat;
      this.lng = () => lng;
    }
  }
  class MapInstance {
    handlers = new Map();
    resizes = 0;
    constructor(host, opts) {
      this.current = opts;
      maps.push(this);
    }
    getCenter() {
      return this.current.center;
    }
    getZoom() {
      return this.current.zoom;
    }
    updateBy(center, zoom) {
      this.current = { center, zoom };
    }
    autoResize() {
      this.resizes++;
    }
    getProjection() {
      return { fromCoordToOffset: (p) => ({ x: p.lng(), y: p.lat() }) };
    }
    destroy() {
      this.removed = true;
    }
  }
  const sdk = {
    Map: MapInstance,
    LatLng: Coord,
    Event: {
      addListener(map, name, fn) {
        map.handlers.set(name, fn);
        return { map, name };
      },
      removeListener({ map, name }) {
        map.handlers.delete(name);
      },
    },
  };
  const host = { clientWidth: 0, clientHeight: 0 };
  const events = [];
  const hooks = {
    ready() {
      events.push("ready");
    },
    failed(reason) {
      events.push(reason);
    },
    draw() {},
    idle(view) {
      events.push(view);
    },
    click(point) {
      events.push(point);
    },
  };
  const start = (locked = false) =>
    mountNaver(host, "local-test", { center, zoom: 13 }, hooks, locked);
  const first = start(),
    second = start(true);
  t.after(() => {
    first.stop();
    second.stop();
  });
  assert.equal(scripts.length, 1);
  assert.equal(
    new URL(scripts[0].src).searchParams.get("ncpKeyId"),
    "local-test",
  );
  scripts[0].onerror();
  assert.equal(scripts.length, 2, "두 지도가 하나의 재시도를 공유한다");
  assert.equal(scripts[0].onerror, null);
  assert.equal(scripts[1].src, scripts[0].src);
  assert.deepEqual(events, []);
  win.naver = { maps: sdk };
  win.saitnalMapReady();
  await Promise.resolve();
  assert.equal(maps.length, 2);
  const [one, two] = maps;
  one.handlers.get("init")();
  two.handlers.get("init")();
  assert.equal(one.current.draggable, true);
  assert.equal(two.current.draggable, false);
  assert.equal(two.current.pinchZoom, false);
  two.handlers.get("click")({ coord: new Coord(35, 129) });
  assert.deepEqual(events, ["ready", "ready"]);
  first.resize();
  assert.equal(one.resizes, 0);
  host.clientWidth = 320;
  host.clientHeight = 300;
  first.resize();
  assert.equal(one.resizes, 1);
  assert.equal(two.resizes, 0);
  const daegu = { center: { lat: 35.87, lng: 128.6 }, zoom: 15 };
  first.set(daegu);
  one.handlers.get("idle")();
  one.handlers.get("click")({ coord: new Coord(37, 127) });
  assert.deepEqual(events, ["ready", "ready", daegu, { lat: 37, lng: 127 }]);
  assert.deepEqual(first.project(daegu.center), { x: 128.6, y: 35.87 });
  first.stop();
  assert.equal(one.handlers.size, 0);
  assert.equal(one.removed, true);
  assert.ok(two.handlers.size > 0);
  win.navermap_authFailure();
  assert.equal(events.at(-1), "auth");
  assert.equal(two.handlers.size, 0);
  assert.equal(previousAuthCalled, 1);
  assert.equal(win.navermap_authFailure, previous);
});

test("SDK 자동 재시도는 한 번뿐이며 인증 실패와 화면 이탈 시에는 중단한다", async (t) => {
  const scripts = [],
    events = [];
  const win = (globalThis.window = { setTimeout, clearTimeout });
  globalThis.document = {
    createElement: () => ({
      remove() {
        this.removed = true;
      },
    }),
    head: {
      appendChild(script) {
        scripts.push(script);
      },
    },
  };
  t.after(() => {
    delete globalThis.window;
    delete globalThis.document;
  });
  const start = () =>
    mountNaver(
      {},
      "local-test",
      { center, zoom: 13 },
      {
        ready() {
          events.push("ready");
        },
        failed(reason) {
          events.push(reason);
        },
        draw() {},
        idle() {},
        click() {},
      },
    );
  const first = start();
  scripts[0].onerror();
  assert.equal(scripts.length, 2);
  assert.deepEqual(events, []);
  scripts[1].onerror();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(scripts[0].removed, true);
  assert.equal(scripts[1].removed, true);
  assert.deepEqual(events, ["loading"]);
  assert.equal(win.saitnalMapReady, undefined);
  first.stop();
  const next = start();
  assert.equal(scripts.length, 3);
  next.stop();
  scripts[2].onerror();
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(events, ["loading"]);
  assert.equal(scripts.length, 3);
  assert.equal(win.navermap_authFailure, undefined);
  const denied = start();
  win.navermap_authFailure();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(scripts.length, 4);
  assert.deepEqual(events, ["loading", "auth"]);
  denied.stop();
  assert.equal(win.navermap_authFailure, undefined);
});
