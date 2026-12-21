import test from "node:test";
import assert from "node:assert/strict";
import {
  clusterPins,
  demoOffset,
  demoPixel,
  expandCluster,
  focusOffset,
  level,
  observeMapHold,
  sameView,
  validPoint,
} from "../lib/mapGeometry.ts";
import { mountNaver, lookupPinAddress } from "../lib/mapNaver.ts";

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

test("드래그에 대비한 화면 밖 핀은 화면 안의 핀을 묶거나 가리지 않는다", () => {
  const points = [
    { id: "away", lat: 35, lng: -70 },
    { id: "nearby", lat: 35, lng: -10 },
    { id: "visible", lat: 35, lng: 8 },
  ];
  const pins = clusterPins(
    points,
    (p) => ({ x: p.lng, y: p.lat }),
    300,
    200,
    "nearby",
    50,
  );
  assert.equal(pins.length, 2);
  assert.deepEqual(
    pins.filter((p) => p.buffered).flatMap((p) => p.items),
    [points[1]],
  );
  assert.deepEqual(
    pins.filter((p) => !p.buffered).flatMap((p) => p.items),
    [points[2]],
  );
});

test("묶음 안의 서로 다른 좌표는 분리해 확대하고 같은 건물과 최대 줌은 목록으로 연다", () => {
  const a = { ...center, id: "a" };
  const b = { ...center, id: "b" };
  assert.equal(expandCluster([a, b], 13), null);
  assert.equal(expandCluster([a, { ...b, lat: b.lat + 0.00008 }], 13), null);
  assert.equal(expandCluster([a, { ...b, lat: null }], 13), null);
  const c = { ...b, lng: b.lng + 0.002 };
  assert.equal(expandCluster([a, c], 21), null);
  const view = expandCluster([a, c], 13);
  assert.ok(view.zoom > 13 && view.zoom <= 21);
  assert.equal(view.center.lng, (a.lng + c.lng) / 2);
  const dx = demoPixel(c, view.zoom).x - demoPixel(a, view.zoom).x;
  assert.ok(dx > 46 && dx < 150);
});

test("하단 카드에서 실제 지도와 겹친 부분만큼 보정하며 전체 화면에서는 이동하지 않는다", () => {
  const rect = { bottom: 750, height: 600 };
  assert.equal(focusOffset(rect, 850, 80), 0);
  assert.equal(focusOffset(rect, 850, 240), 70);
  assert.equal(focusOffset(rect, 850, 700), null);
});

test("500ms 길게 누르기는 손떨림만 허용하고 이동·확대·손 떼기·화면 이탈 시 취소한다", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const doc = new EventTarget();
  const point = { clientX: 100, clientY: 140, pointerId: 1 };
  let taps = 0;
  function hold() {
    return observeMapHold(doc, point, () => taps++);
  }
  function send(type, updates) {
    doc.dispatchEvent(Object.assign(new Event(type), point, updates));
  }
  hold();
  send("pointermove", { clientX: 102 });
  t.mock.timers.tick(499);
  assert.equal(taps, 0);
  t.mock.timers.tick(1);
  assert.equal(taps, 1);
  for (const type of [
    "pointerup",
    "pointercancel",
    "pointerdown",
    "scroll",
    "lostpointercapture",
    "visibilitychange",
  ]) {
    hold();
    send(type);
  }
  hold();
  send("pointermove", { clientY: 145 });
  hold();
  send("pointermove", { pointerId: 2 });
  const cancel = hold();
  cancel();
  t.mock.timers.tick(1000);
  assert.equal(taps, 1);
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
    morph(center, zoom, options) {
      this.animation = options;
      this.updateBy(center, zoom);
    }
    autoResize() {
      this.resizes++;
    }
    getProjection() {
      // Keep the SDK pane anchored in Daejeon as the viewport moves to
      // Daegu. Treating its offsets as DOM pixels would select the old city.
      const scale = 6000 * 2 ** (this.getZoom() - 13);
      return {
        fromCoordToOffset: (p) => ({
          x: 160 + (p.lng() - center.lng) * scale,
          y: 150 - (p.lat() - center.lat) * scale,
        }),
        fromOffsetToCoord: (p) =>
          new Coord(
            center.lat - (p.y - 150) / scale,
            center.lng + (p.x - 160) / scale,
          ),
      };
    }
    destroy() {
      this.removed = true;
    }
  }
  const markers = [];
  const sdk = {
    Map: MapInstance,
    Size: class {
      constructor(width, height) {
        Object.assign(this, { width, height });
      }
    },
    Marker: class {
      handlers = new Map();
      changes = [];
      constructor(options) {
        Object.assign(this, options);
        markers.push(this);
      }
      setPosition(position) {
        this.changes.push([position.lat(), position.lng()]);
      }
      setZIndex(order) {
        this.changes.push(order);
      }
      setMap(map) {
        this.changes.push(map);
      }
    },
    LatLng: Coord,
    Point: class {
      constructor(x, y) {
        this.x = x;
        this.y = y;
      }
    },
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
  let active = false;
  const moving = [];
  let gestures = 0;
  const events = [];
  let draws = 0;
  const hooks = {
    active: () => active,
    dragStart: () => gestures++,
    moving(value) {
      moving.push(value);
    },
    ready() {
      events.push("ready");
    },
    failed(reason) {
      events.push(reason);
    },
    draw() {
      draws++;
    },
    idle(view) {
      assert.equal(
        moving.at(-1),
        true,
        "새 중심 좌표를 전한 뒤 확정을 허용한다",
      );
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
  win.saitnalMapReady();
  win.naver = { maps: sdk };
  await new Promise((resolve) => setTimeout(resolve, 5));
  assert.equal(scripts.length, 2, "콜백 직후 같은 실행 주기에 SDK가 등록되면 추가 요청 없이 준비된다");
  assert.equal(maps.length, 0, "크기가 0인 지도는 아직 생성하지 않는다");
  host.clientWidth = 320;
  host.clientHeight = 300;
  first.resize();
  assert.equal(maps.length, 0, "숨긴 지도는 크기가 있어도 대기한다");
  active = true;
  globalThis.document.hidden = true;
  first.resize();
  assert.equal(maps.length, 0, "백그라운드에서는 렌더링하지 않는다");
  globalThis.document.hidden = false;
  first.resize();
  second.resize();
  first.resize();
  assert.equal(maps.length, 2);
  const [one, two] = maps;
  const pixel = { x: 160, y: 150 };
  assert.equal(first.unproject(pixel), null);
  one.handlers.get("init")();
  two.handlers.get("init")();
  assert.deepEqual(first.unproject(pixel), center);
  assert.equal(first.unproject({ x: NaN, y: 36 }), null);
  assert.equal(first.unproject({ x: 127, y: -1e6 }), null);
  assert.equal(one.current.draggable, true);
  assert.equal(one.current.disableKineticPan, false);
  assert.equal(one.current.overlayZoomEffect, "all");
  assert.equal(one.current.tileTransition, false, "축소 후 마커 병합 시 이전 타일의 배율을 남기지 않는다");
  assert.equal(two.current.tileTransition, false);
  assert.equal(two.current.disableKineticPan, true);
  assert.equal(two.current.draggable, false);
  assert.equal(two.current.pinchZoom, false);
  two.handlers.get("click")({ coord: new Coord(35, 129) });
  assert.deepEqual(events, ["ready", "ready"]);
  const layout = { width: 46, height: 48, anchorX: 23, anchorY: 48 };
  const content = {};
  let taps = 0;
  const saved = first.marker(content, layout, center, 1, () => taps++);
  const savedMarker = markers[0];
  assert.equal(savedMarker.map, one);
  assert.deepEqual(
    [savedMarker.position.lat(), savedMarker.position.lng()],
    [center.lat, center.lng],
  );
  assert.equal(savedMarker.icon.content, content);
  assert.deepEqual({ ...savedMarker.icon.anchor }, { x: 23, y: 48 });
  assert.deepEqual({ ...savedMarker.icon.size }, { width: 46, height: 48 });
  assert.equal(savedMarker.clickable, true);
  savedMarker.handlers.get("click")();
  assert.equal(taps, 1);
  const preview = second.marker({}, layout, center, 2);
  assert.equal(markers[1].clickable, false);
  assert.equal(markers[1].handlers.size, 0);
  preview.detach();
  preview.detach();
  assert.deepEqual(markers[1].changes, [null]);
  host.clientHeight = 0;
  first.resize();
  assert.equal(one.resizes, 0);
  host.clientWidth = 320;
  host.clientHeight = 300;
  first.resize();
  assert.equal(one.resizes, 1);
  assert.equal(two.resizes, 0);
  const daegu = { center: { lat: 35.87, lng: 128.6 }, zoom: 15 };
  first.set({ ...daegu, zoom: 13 });
  assert.deepEqual(
    first.unproject(pixel),
    daegu.center,
    "대구 이동 후 중앙을 길게 누르기",
  );
  assert.deepEqual(first.project(daegu.center), pixel, "저장 핀도 대구에 표시");
  assert.deepEqual(second.unproject(pixel), center, "다른 지도는 대전 유지");
  const held = first.unproject({ x: 100, y: 180 });
  assert.ok(Math.abs(held.lat - 35.865) < 1e-9);
  assert.ok(Math.abs(held.lng - 128.59) < 1e-9);
  first.set(daegu);
  one.handlers.get("dragstart")();
  one.handlers.get("pinch")();
  one.handlers.get("pinch")();
  assert.equal(gestures, 1, "한 제스처에서 한 번만 직접 위치 조정을 시작한다");
  assert.deepEqual(first.currentView(), daegu, "줌 버튼은 idle 전에도 SDK의 현재 위치를 사용한다");
  one.handlers.get("bounds_changed")();
  assert.equal(draws, 1);
  one.handlers.get("dragend")?.();
  assert.deepEqual(
    moving,
    [true],
    "손을 떼도 관성 이동 중에는 확정하지 않는다",
  );
  one.handlers.get("center_changed")();
  one.handlers.get("zoom_changed")();
  one.handlers.get("bounds_changed")();
  assert.equal(
    draws,
    1,
    "줌 애니메이션 중에는 묶음의 기준 핀을 교체하지 않는다",
  );
  saved.update({ ...center }, 1);
  assert.deepEqual(
    savedMarker.changes,
    [],
    "지도 이동으로 장소의 좌표를 다시 쓰지 않는다",
  );
  assert.deepEqual(moving, [true], "이동 중에는 중복 알림을 보내지 않는다");
  one.handlers.get("idle")();
  assert.deepEqual(moving, [true, false]);
  one.handlers.get("click")({ coord: new Coord(37, 127) });
  assert.deepEqual(events, ["ready", "ready", daegu, { lat: 37, lng: 127 }]);
  one.handlers.get("zoom_changed")();
  one.handlers.get("idle")();
  one.handlers.get("center_changed")();
  one.handlers.get("idle")();
  assert.deepEqual(
    moving,
    [true, false, true, false, true, false],
    "드래그 없는 줌이나 중심 이동도 idle을 기다린다",
  );
  host.clientWidth = 390;
  host.clientHeight = 590;
  first.resize();
  assert.deepEqual(first.project(daegu.center), { x: 195, y: 295 });
  const afterZoom = first.unproject({ x: 155, y: 339 });
  assert.ok(Math.abs(afterZoom.lat - (35.87 - 44 / 24000)) < 1e-9);
  assert.ok(Math.abs(afterZoom.lng - (128.6 - 40 / 24000)) < 1e-9);
  const pin = first.project(afterZoom);
  assert.ok(Math.abs(pin.x - 155) < 1e-6 && Math.abs(pin.y - 339) < 1e-6);
  saved.update(center, 3);
  saved.update({ lat: NaN, lng: 127 }, 2);
  saved.update(daegu.center, 3);
  assert.deepEqual(savedMarker.changes, [3, [35.87, 128.6]]);
  assert.equal(markers.length, 2, "선택과 위치 수정은 기존 마커를 재사용한다");
  assert.equal(gestures, 1, "일반 중심 이동과 확대가 위치를 직접 지정하지 않는다");
  assert.equal(first.currentView().zoom, daegu.zoom);
  const homes = [0, 1].map(() => first.marker({}, layout, daegu.center, 2, () => taps++));
  for (const house of markers.slice(-2)) {
    assert.deepEqual({ ...house.icon.anchor }, { x: 23, y: 48 });
    assert.deepEqual([house.position.lat(), house.position.lng()], [daegu.center.lat, daegu.center.lng]);
    house.handlers.get("click")();
  }
  assert.equal(taps, 3, "같은 위치의 집 두 곳도 각각 선택할 수 있다");
  const homeView = { center, zoom: 17 };
  first.set(homeView, true);
  assert.ok(one.animation.duration > 0);
  assert.deepEqual(first.currentView(), homeView);
  win.matchMedia = () => ({ matches: true });
  one.animation = null;
  first.set(daegu, true);
  assert.equal(one.animation, null, "동작 줄이기에서는 애니메이션 없이 이동한다");
  assert.equal(gestures, 1);
  homes[0].detach();
  homes[1].update(center, 2);
  first.stop();
  assert.deepEqual(markers[2].changes, [null]);
  assert.deepEqual(markers[3].changes, [[center.lat, center.lng], null]);
  assert.ok(markers.slice(-2).every((house) => !house.handlers.size));
  saved.detach();
  saved.update(center, 2);
  assert.equal(savedMarker.handlers.size, 0);
  assert.deepEqual(savedMarker.changes, [3, [35.87, 128.6], null]);
  assert.equal(first.marker({}, layout, center, 1), undefined);
  assert.equal(first.unproject(pixel), null);
  assert.equal(first.currentView(), undefined);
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

test("a selected pin has a temporary address and a safe fallback on denial", async t => {
  const calls = [];
  globalThis.window = {setTimeout,clearTimeout};
  t.after(() => { delete globalThis.window; });
  assert.equal(await lookupPinAddress(center), "");
  window.naver = {maps: {
    LatLng: class { constructor(lat,lng) { this.lat=lat; this.lng=lng; } },
    Service: { Status:{OK:200}, reverseGeocode(options,done) {
      calls.push(options);
      done(calls.length===1 ? 200 : 403, {v2:{address:{roadAddress:"Test Road"}}});
    }},
  }};
  assert.equal(await lookupPinAddress(center), "Test Road");
  assert.equal(await lookupPinAddress(center), "");
  assert.equal(calls[0].coords.lat,center.lat);
  assert.equal(calls[0].coords.lng,center.lng);
  assert.equal(await lookupPinAddress({lat:NaN,lng:0}),"");
  assert.equal(calls.length,2);
});
