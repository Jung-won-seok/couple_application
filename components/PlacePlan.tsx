"use client";

import { useLocale } from "./Language";
import { placeText, placeCount } from "../lib/placeMessages";
import { useMemo, useState } from "react";
import type { Place, Plan } from "../lib/model";
import { pretty } from "../lib/calendar";
import { matchPlace } from "../lib/places";
import { alreadyAdded } from "./PlacePicker";
import { useRoom } from "./room";
import { Dialog, Field, Icon } from "./ui";
import styles from "./PlacePlan.module.css";

export function PlacePlan({
  place,
  close,
}: {
  place: Place;
  close: () => void;
}) {
  const { lang, t } = useLocale();
  const tr = placeText(lang);
  const { open, space, today } = useRoom();
  const [ids, setIds] = useState([place.id]);
  const [time, setTime] = useState("");
  const [choosing, setChoosing] = useState(false);
  const [query, setQuery] = useState("");
  const byId = useMemo(
    () => new Map(space.places.map((p) => [p.id, p])),
    [space.places],
  );
  const selected = ids.map((id) => byId.get(id)).filter((p): p is Place => !!p);
  const matches = useMemo(
    () => (choosing ? space.places.filter((p) => matchPlace(p, query)) : []),
    [space.places, choosing, query],
  );
  const dates = useMemo(
    () =>
      space.plans
        .filter((p) => p.kind === "date" && p.start_day)
        .sort((a, b) => {
          const pastA = a.end_day! < today;
          const pastB = b.end_day! < today;
          return pastA !== pastB
            ? Number(pastA) - Number(pastB)
            : (pastA ? -1 : 1) * a.start_day!.localeCompare(b.start_day!);
        }),
    [space.plans, today],
  );

  function toggle(p: Place) {
    const next = selected.map((item) => item.id);
    setIds(
      next.includes(p.id) ? next.filter((id) => id !== p.id) : [...next, p.id],
    );
  }
  function move(index: number, delta: number) {
    const next = selected.map((item) => item.id);
    const to = index + delta;
    [next[index], next[to]] = [next[to], next[index]];
    setIds(next);
  }
  function edit(existing?: Plan) {
    if (!selected.length) return;
    close();
    open({
      type: "edit",
      kind: "date",
      plan: existing,
      day: today,
      presetPlaces: selected,
      presetTime: time,
    });
  }

  return (
    <Dialog
      title={tr("데이트에 추가")}
      onClose={close}
      dirty={!!time || ids.length !== 1 || ids[0] !== place.id}
    >
      <div className={styles.body}>
        <div className={styles.heading}>
          <h3 aria-live="polite">{t("방문 순서 · " + selected.length + "곳", "Маршрут · " + placeCount(selected.length))}</h3>
          <button
            className="link"
            aria-expanded={choosing}
            onClick={() => {
              setChoosing(!choosing);
              setQuery("");
            }}
          >
            <Icon name={choosing ? "check" : "plus"} size={16} />
            {choosing ? tr("선택 완료") : tr("맛집 더 고르기")}
          </button>
        </div>
        {selected.length !== ids.length && (
          <small role="status">{tr("선택 중에 삭제된 장소는 제외했어요.")}</small>
        )}
        {choosing ? (
          <>
            <label className="field">
              <input
                type="search"
                aria-label={tr("동선에 넣을 맛집 검색")}
                placeholder={tr("이름, 지역, 메뉴 검색")}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
            </label>
            <div
              className={styles.choices}
              role="group"
              aria-label={tr("함께 갈 맛집")}
            >
              {matches.map((p) => {
                const index = selected.findIndex((item) => item.id === p.id);
                return (
                  <button
                    key={p.id}
                    aria-pressed={index >= 0}
                    onClick={() => toggle(p)}
                  >
                    <b>
                      {index < 0 ? <Icon name="plus" size={16} /> : index + 1}
                    </b>
                    <PlaceName place={p} />
                    {index >= 0 && <Icon name="check" size={18} />}
                  </button>
                );
              })}
              {!matches.length && (
                <small>{tr("저장한 맛집 중에 검색 결과가 없어요.")}</small>
              )}
            </div>
            <small>{tr("선택한 순서대로 담아요. 다시 누르면 선택이 해제돼요.")}</small>
          </>
        ) : (
          <>
            {selected.length > 0 ? (
              <ol className={styles.route} aria-label={tr("선택한 맛집 순서")}>
                {selected.map((p, i) => (
                  <li key={p.id}>
                    <b>{i + 1}</b>
                    <PlaceName place={p} />
                    {selected.length > 1 && (
                      <>
                        <button
                          aria-label={p.name + " " + tr("위로")}
                          disabled={i === 0}
                          onClick={() => move(i, -1)}
                        >
                          <Icon name="left" size={18} />
                        </button>
                        <button
                          aria-label={p.name + " " + tr("아래로")}
                          disabled={i === selected.length - 1}
                          onClick={() => move(i, 1)}
                        >
                          <Icon name="right" size={18} />
                        </button>
                      </>
                    )}
                  </li>
                ))}
              </ol>
            ) : (
              <small role="status">
                {tr("맛집 더 고르기에서 한 곳 이상 골라 주세요.")}
              </small>
            )}
            <Field label={tr("방문 시간 (선택)")}>
              <input
                type="time"
                value={time}
                onChange={(e) => setTime(e.target.value)}
              />
            </Field>
            <small>
              {selected.length > 1 &&
                tr("처음 추가하는 장소에 이 시간을 적용해요.") + " "}
              {tr("다음 화면에서 장소별 방문일과 시간, 메모를 정할 수 있어요.")}
            </small>
            <button
              className="primary"
              disabled={!selected.length}
              onClick={() => edit()}
            >
              <Icon name="plus" size={18} /> {tr("새 데이트 만들기")}
            </button>
            <h3>{tr("기존 데이트에 추가")}</h3>
            {!dates.length && <small>{tr("아직 날짜를 잡은 데이트가 없어요.")}</small>}
            {dates.map((p) => {
              const count = selected.filter(
                (item) => !alreadyAdded(p.stops, item),
              ).length;
              return (
                <button
                  className={styles.date}
                  key={p.id}
                  onClick={() => edit(p)}
                  disabled={!count}
                >
                  <span className={styles.name}>
                    <small>
                      {pretty(p.start_day!, true, lang)}
                      {p.end_day! < today && " " + tr("· 지난 데이트")}
                    </small>
                    <strong>{p.title}</strong>
                  </span>
                  <span>
                    {count
                      ? t(count + "곳 추가", "Добавить " + placeCount(count))
                      : selected.length
                        ? tr("이미 추가됨")
                        : tr("선택 대기")}
                  </span>
                </button>
              );
            })}
          </>
        )}
      </div>
    </Dialog>
  );
}

function PlaceName({ place }: { place: Place }) {
  const tr = placeText(useLocale().lang);
  return (
    <span className={styles.name}>
      <strong>{place.name}</strong>
      <small>{place.address || place.menu || tr(place.category)}</small>
    </span>
  );
}
