"use client";

import { useLayoutEffect, useMemo, useState } from "react";
import {
  emptyFilters,
  fitPlaces,
  splitPlaces,
  type MapTab,
  type Filters,
  type PlaceSort,
  type Viewport,
} from "../lib/places";
import { validPoint, MIN_ZOOM, MAX_ZOOM } from "../lib/mapGeometry";
import { useRoom } from "./room";

export type Board = {
  camera:
    | (Viewport & { privateView?: boolean })
    | { homeRevision: string; zoom: number };
  list: boolean;
  query: string;
  filters: Filters;
  order: PlaceSort;
  scroll: number;
  area?: string[];
};

export type Snapshot = { tab: MapTab; wish: Board; visited: Board };
function restore(key: string, fallback: Record<MapTab, Viewport>): Snapshot {
  let saved: Partial<Record<MapTab, Viewport>> & { tab?: MapTab } = {};
  try {
    saved = JSON.parse(localStorage.getItem(key) || "null") ?? {};
  } catch {}
  function board(tab: MapTab): Board {
    const v = saved[tab];
    const valid =
      v?.center &&
      validPoint(v.center) &&
      Number.isInteger(v.zoom) &&
      v.zoom >= MIN_ZOOM &&
      v.zoom <= MAX_ZOOM;
    return {
      camera: valid
        ? { center: { lat: v.center.lat, lng: v.center.lng }, zoom: v.zoom }
        : fallback[tab],
      list: false,
      filters: emptyFilters,
      query: "",
      order: "최근 저장순",
      scroll: 0,
    };
  }
  return {
    tab: saved.tab === "visited" ? "visited" : "wish",
    wish: board("wish"),
    visited: board("visited"),
  };
}

export function usePlaceBoards() {
  const { uid, space, placeSession } = useRoom();
  const groups = useMemo(() => splitPlaces(space.places), [space.places]);
  const key = "saitnal:maps:v1:" + space.couple.id + ":" + uid;
  const [state, set] = useState<Snapshot>(
    () =>
      placeSession?.current?.boards ??
      restore(key, {
        wish: fitPlaces(groups.wish),
        visited: fitPlaces(groups.visited),
      }),
  );
  const [showHomes, setShowHomes] = useState(
    () => placeSession?.current?.showHomes ?? true,
  );
  const { tab } = state;
  function patch(changes: Partial<Board>, target = tab) {
    set((prev) => ({ ...prev, [target]: { ...prev[target], ...changes } }));
  }
  function switchTo(
    target: MapTab,
    scroll: number,
    changes: Partial<Board> = {},
  ) {
    set((prev) => {
      const next = { ...prev, [prev.tab]: { ...prev[prev.tab], scroll } };
      return {
        ...next,
        tab: target,
        [target]: { ...next[target], ...changes },
      };
    });
  }
  useLayoutEffect(() => {
    if (placeSession) placeSession.current = { boards: state, showHomes };
  }, [placeSession, state, showHomes]);

  // Persist only ordinary map views, never search strings, home jumps or
  // geolocation readings. Saved viewports are scoped to one account.
  useLayoutEffect(() => {
    function camera({ camera }: Board) {
      if (!("center" in camera) || camera.privateView) return;
      const { lat, lng } = camera.center;
      if (
        space.homes?.some(
          (h) => Math.abs(lat - h.lat) + Math.abs(lng - h.lng) < 0.0001,
        )
      )
        return;
      return {
        center: { lat: +lat.toFixed(5), lng: +lng.toFixed(5) },
        zoom: camera.zoom,
      };
    }
    try {
      localStorage.setItem(
        key,
        JSON.stringify({
          tab,
          wish: camera(state.wish),
          visited: camera(state.visited),
        }),
      );
    } catch {
      /* Storage blocked. The in-memory session still works. */
    }
  }, [key, tab, state.wish.camera, state.visited.camera, space.homes]);
  return {
    tab,
    board: state[tab],
    groups,
    patch,
    switchTo,
    showHomes,
    setShowHomes,
  };
}
