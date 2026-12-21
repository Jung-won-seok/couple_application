// Injected only in the local fixture. No map provider request or real position.
module.exports = function mapSDK() {
  class LatLng {
    constructor(lat, lng) {
      this.lat = () => lat;
      this.lng = () => lng;
    }
  }
  class Point {
    constructor(x, y) {
      Object.assign(this, { x, y });
    }
  }
  class Surface {
    constructor(el, options) {
      this.host = el;
      el.dataset.mapFixture = "true";
      el.style.background =
        "repeating-linear-gradient(28deg,transparent 0 48px,#fff 49px 53px,transparent 54px 77px),repeating-linear-gradient(116deg,transparent 0 61px,#fff 62px 70px,transparent 71px 112px),linear-gradient(40deg,#e2f0e5 15%,#eeeef1 16% 46%,#cbe7fb 47% 54%,#f3f1ec 55%)";
      this.markers = new Set();
      this.updateBy(options.center, options.zoom);
      el.moveMap = (lat, lng, zoom) => {
        this.dragstart?.();
        this.updateBy(new LatLng(lat, lng), zoom);
        this.idle?.();
      };
      setTimeout(() => this.init?.(), 10);
    }
    updateBy(c, z) {
      this.center = c;
      this.zoom = z;
      this.host.dataset.camera = [c.lat(), c.lng(), z].join(",");
      this.autoResize();
      this.bounds_changed?.();
    }
    getProjection() {
      const scale = (256 * 2 ** this.zoom) / 360;
      return {
        fromCoordToOffset: (c) =>
          new Point(c.lng() * scale, -c.lat() * scale * 1.23),
        fromOffsetToCoord: (p) =>
          new LatLng(-p.y / (scale * 1.23), p.x / scale),
      };
    }
    autoResize() {
      this.markers.forEach((m) => m.draw());
    }
    getCenter() {
      return this.center;
    }
    getZoom() {
      return this.zoom;
    }
    destroy() {
      this.markers.clear();
    }
  }
  class Marker {
    constructor({ map, position, icon, zIndex }) {
      Object.assign(this, { map, position, icon });
      const el = (this.el = document.createElement("div"));
      el.style.position = "absolute";
      el.appendChild(icon.content);
      el.onclick = (e) => {
        if (e.detail) this.click?.();
      };
      map.host.appendChild(el);
      map.markers.add(this);
      this.setZIndex(zIndex);
      this.draw();
    }
    draw() {
      const { map, position, icon } = this,
        proj = map.getProjection();
      const p = proj.fromCoordToOffset(position),
        c = proj.fromCoordToOffset(map.center);
      this.el.style.left =
        map.host.clientWidth / 2 + p.x - c.x - icon.anchor.x + "px";
      this.el.style.top =
        map.host.clientHeight / 2 + p.y - c.y - icon.anchor.y + "px";
    }
    setPosition(p) {
      this.position = p;
      this.draw();
    }
    setZIndex(z) {
      this.el.style.zIndex = z;
    }
    setMap() {
      this.map.markers.delete(this);
      this.el.remove();
    }
  }
  window.naver = {
    maps: {
      LatLng,
      Map: Surface,
      Marker,
      Size: Point,
      Point,
      Event: {
        addListener(obj, key, fn) {
          obj[key] = fn;
          return { obj, key };
        },
        removeListener({ obj, key }) {
          delete obj[key];
        },
      },
    },
  };
  window.saitnalMapReady?.();
};
