"use client";

import { useLocale } from "./Language";
import { placeText, placeCount } from "../lib/placeMessages";
import dynamic from "next/dynamic";
import { useEffect, useMemo, useRef, useState } from "react";
import type { Place, Stop } from "../lib/model";
import { naverWeb } from "../lib/naver";
import {
  cities,
  fitPlaces,
  located,
  matchPlace,
  type Point,
} from "../lib/places";
import { useRoom } from "./room";
import { Dialog, Empty, Icon } from "./ui";
import styles from "./PlacePicker.module.css";

function LoadingMap() {
  const tr = placeText(useLocale().lang);
  return <p role="status">{tr("지도를 불러오고 있어요…")}</p>;
}

const PlaceMap = dynamic(
  () => import("./PlaceMap").then((module) => module.PlaceMap),
  { ssr: false, loading: LoadingMap },
);

function inputStop(point?: Point): Stop {
  return { name: "", day: "", time: "", url: "", memo: "", ...point };
}

// Keep a copy in the itinerary. Historical stops never read live place fields.
export function snapshotStop(place: Place, time = ""): Stop {
  return {
    ...inputStop(),
    place_id: place.id,
    name: place.name,
    address: place.address,
    memo: place.memo,
    time,
    url: naverWeb(place),
    ...(located(place) ? { lat: place.lat, lng: place.lng } : {}),
  };
}

export function alreadyAdded(stops: Stop[], place: Place) {
  return stops.some((stop) => {
    if (stop.place_id) return stop.place_id === place.id;
    if (stop.name.trim() !== place.name.trim()) return false;
    // Distinguish different branches with the same name.
    return (
      (stop.lat != null && stop.lat === place.lat && stop.lng === place.lng) ||
      (Boolean(stop.address?.trim()) &&
        stop.address?.trim() === place.address.trim()) ||
      (Boolean(stop.url) && stop.url === place.naver_url)
    );
  });
}

type PickerProps = {
  stops: Stop[];
  onAdd: (stops: Stop[]) => void;
  onClose: () => void;
};

export function PlacePicker({ stops, onAdd, onClose }: PickerProps) {
  const { lang, t } = useLocale();
  const tr = placeText(lang);
  const { space } = useRoom();
  const places = space.places;
  const [onMap, setOnMap] = useState(false);
  const [search, setSearch] = useState("");
  const [chosen, setChosen] = useState<string[]>([]);
  const [view, setView] = useState(() => fitPlaces(places));
  const [picking, setPicking] = useState(false);
  const [ready, setReady] = useState(false);
  const [settled, setSettled] = useState(false);
  const [notice, setNotice] = useState("");
  const map = useRef<HTMLDivElement>(null);
  const chips = useRef<HTMLDivElement>(null);
  const filtered = useMemo(
    () => places.filter((place) => matchPlace(place, search)),
    [places, search],
  );
  const unavailable = useMemo(
    () =>
      new Set(places.filter((p) => alreadyAdded(stops, p)).map((p) => p.id)),
    [places, stops],
  );
  const byId = useMemo(() => new Map(places.map((p) => [p.id, p])), [places]);
  const selectedIds = useMemo(
    () => chosen.filter((id) => byId.has(id)),
    [chosen, byId],
  );
  const selected = selectedIds.map((id) => byId.get(id)!);
  useEffect(() => {
    if (onMap && window.matchMedia("(max-height: 800px)").matches)
      map.current?.scrollIntoView({ block: "nearest" });
  }, [onMap]);
  useEffect(() => {
    const row = chips.current;
    if (row) row.scrollLeft = row.scrollWidth;
  }, [selected.length]);

  function toggle(place: Place) {
    if (unavailable.has(place.id)) {
      setNotice(place.name);
      return;
    }
    setNotice("");
    setChosen((list) =>
      list.includes(place.id)
        ? list.filter((id) => id !== place.id)
        : [...list, place.id],
    );
  }
  function changeView(map: boolean) {
    if (map === onMap) return;
    setReady(false);
    setSettled(false);
    setPicking(false);
    setNotice("");
    setOnMap(map);
  }
  function add(manual?: Stop) {
    const next = selected.map((place) => snapshotStop(place));
    if (manual) next.push(manual);
    if (next.length) onAdd(next);
  }
  return (
    <Dialog
      title={tr("장소 추가")}
      dirty={picking || selected.length > 0}
      onClose={onClose}
    >
      <div className={styles.picker}>
        <div
          className={styles.modes}
          role="group"
          aria-label={tr("장소를 추가하는 방법")}
        >
          <button
            type="button"
            aria-pressed={!onMap}
            onClick={() => changeView(false)}
          >
            {tr("저장한 맛집")}
          </button>
          <button
            type="button"
            aria-pressed={onMap}
            onClick={() => changeView(true)}
          >
            {tr("지도에서 선택")}
          </button>
          <button type="button" onClick={() => add(inputStop())}>
            {tr("직접 입력")} <Icon name="right" size={14} />
          </button>
        </div>
        {!picking && (
          <label className="field">
            <input
              type="search"
              aria-label={tr("저장한 맛집 검색")}
              placeholder={tr("이름, 지역, 메뉴, 메모 검색")}
              value={search}
              onChange={(event) => {
                setSearch(event.target.value);
                setNotice("");
              }}
            />
          </label>
        )}
        {onMap ? (
          <>
            <div className={styles.mapTo}>
              {(["대전", "대구"] as const).map((city) => (
                <button
                  type="button"
                  key={city}
                  onClick={() => setView({ center: cities[city], zoom: 13 })}
                >
                  {tr(city)}
                </button>
              ))}
              <button
                type="button"
                disabled={!filtered.some(located)}
                onClick={() => setView(fitPlaces(filtered))}
              >
                {search.trim() ? tr("검색 핀") : tr("전체 핀")}
              </button>
              <button
                type="button"
                aria-pressed={picking}
                disabled={!ready && !picking}
                onClick={() => {
                  setPicking(!picking);
                  setNotice("");
                }}
              >
                {picking ? tr("위치 선택 취소") : tr("새 위치 찍기")}
              </button>
            </div>
            <div className={styles.map} ref={map}>
              <PlaceMap
                {...view}
                places={picking ? [] : filtered}
                selectedId={selected.at(-1)?.id}
                selectedIds={selectedIds}
                onView={(center, zoom) => setView({ center, zoom })}
                onSelect={toggle}
                picking={picking}
                onPick={(center) => setView((v) => ({ ...v, center }))}
                onReady={setReady}
                onSettledChange={setSettled}
                locate
              />
            </div>
            <small>
              {picking
                ? tr("지점을 누르거나 중심 핀을 맞춰 주세요. 장소 이름은 다음 화면에서 입력해요.")
                : search && !filtered.some(located)
                  ? tr("검색 결과에 위치가 등록된 맛집이 없어요. 목록에서 확인해 보세요.")
                  : tr("핀을 누르면 선택돼요. 핀이 없는 맛집은 목록에서 골라 주세요.")}
            </small>
          </>
        ) : filtered.length ? (
          <div
            className={styles.results}
            role="group"
            aria-label={tr("저장한 맛집 목록")}
          >
            {filtered.map((p) => {
              const index = selectedIds.indexOf(p.id);
              const added = unavailable.has(p.id);
              return (
                <button
                  type="button"
                  key={p.id}
                  disabled={added}
                  aria-pressed={index !== -1}
                  onClick={() => toggle(p)}
                >
                  <span className={styles.number}>
                    {index < 0 ? (
                      <Icon name={added ? "date" : "plus"} size={17} />
                    ) : (
                      index + 1
                    )}
                  </span>
                  <span className={styles.text}>
                    <strong>{p.name}</strong>
                    <small>
                      {[
                        tr(p.category),
                        p.address ||
                          p.menu ||
                          (p.lat == null ? tr("위치 미지정") : ""),
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </small>
                  </span>
                  {added && <small>{tr("동선에 있음")}</small>}
                </button>
              );
            })}
          </div>
        ) : (
          <Empty
            icon="date"
            title={search ? tr("검색 결과가 없어요") : tr("아직 저장한 맛집이 없어요")}
            action={
              search ? (
                <button
                  type="button"
                  className="link"
                  onClick={() => setSearch("")}
                >
                  {tr("검색 초기화")}
                </button>
              ) : undefined
            }
          >
            {!search && tr("지도에서 위치를 고르거나 직접 입력해 보세요.")}
          </Empty>
        )}
        <div className={styles.footer}>
          {notice && (
            <p role="status" className="info">
              {tr("이미 동선에 있는 장소예요.")} {notice}
            </p>
          )}
          {chosen.length !== selected.length && (
            <p role="status" className="info">
              {tr("선택 중에 삭제된 장소는 제외했어요.")}
            </p>
          )}
          {selected.length > 0 ? (
            <div
              ref={chips}
              className={styles.picks}
              role="group"
              aria-label={tr("선택한 순서")}
            >
              {selected.map((p, i) => (
                <button
                  type="button"
                  key={p.id}
                  aria-label={p.name + " " + tr("선택 해제")}
                  onClick={() => toggle(p)}
                >
                  <span>
                    {i + 1} · {p.name}
                  </span>
                  <Icon name="close" size={15} />
                </button>
              ))}
            </div>
          ) : (
            <small>{tr("여러 곳을 고르면 선택한 순서대로 추가돼요.")}</small>
          )}
          {picking ? (
            <button
              className="primary"
              type="button"
              disabled={!ready || !settled}
              onClick={() => add(inputStop(view.center))}
            >
              {selected.length
                ? t(`선택한 ${selected.length}곳과 이 위치 추가`, `Добавить ${placeCount(selected.length)} и эту точку`)
                : tr("이 위치로 선택")}
            </button>
          ) : (
            <button
              className="primary"
              type="button"
              onClick={() => add()}
              disabled={!selected.length}
            >
              {selected.length
                ? t(`${selected.length}곳 추가`, `Добавить ${placeCount(selected.length)}`)
                : tr("추가할 장소를 골라 주세요")}
            </button>
          )}
        </div>
      </div>
    </Dialog>
  );
}
