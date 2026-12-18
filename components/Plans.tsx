"use client";
import { MediaTile } from "./MediaTile";
import { belongsToPlan } from "../lib/album";
import { useEffect, useRef, useState, type FormEvent } from "react";
import {
  categories,
  kindName,
  webUrl,
  type Category,
  type Kind,
  type Place,
  type Stop,
} from "../lib/model";
import { check, db } from "../lib/db";
import { useLocale } from "./Language";
import { useRoom, type Panel } from "./room";
import { canNavigate, naverApp, naverWeb } from "../lib/naver";
import { alreadyAdded, PlacePicker, snapshotStop } from "./PlacePicker";
import placeStyles from "./PlacePicker.module.css";
import styles from "./Everyday.module.css";
import { Dialog, Empty, Field, Icon, Notice, Section, useAction } from "./ui";
type EditPanel = Extract<Panel, { type: "edit" }>;
function prepareItinerary(panel: EditPanel, from: string, lang: "ko" | "ru") {
  const stops = [...(panel.plan?.stops ?? [])];
  const presets = panel.presetPlaces ?? [];
  let first: Place | undefined;
  let skipped = 0;
  for (const place of presets) {
    if (alreadyAdded(stops, place)) {
      skipped++;
      continue;
    }
    stops.push({
      ...snapshotStop(place, first ? "" : panel.presetTime),
      day: panel.bucket ? "" : from,
    });
    first ??= place;
  }
  const category: Category =
    first?.category === "카페" || first?.category === "디저트"
      ? "카페"
      : first?.category === "맛집" || first?.category === "술집"
        ? "맛집"
        : first
          ? "체험"
          : "데이트";
  const title =
    first &&
    (panel.bucket || first.name.length > (lang === "ru" ? 89 : 95)
      ? first.name
      : lang === "ru"
        ? "Свидание · " + first.name
        : first.name + " 데이트");
  return { stops, title, category, skipped, hasNew: Boolean(first) };
}

function mapDestination(s: Stop) {
  return {
    name: s.name,
    address: s.address,
    lat: s.lat ?? null,
    lng: s.lng ?? null,
    naver_url: s.url,
  };
}

function StopPosition({ stop }: { stop: Stop }) {
  const { t } = useLocale();
  if (stop.address) return <small>{stop.address}</small>;
  if (typeof stop.lat !== "number" || typeof stop.lng !== "number") return null;
  return (
    <small>
      {t("지도 위치", "На карте")} · {stop.lat.toFixed(5)},{" "}
      {stop.lng.toFixed(5)}
    </small>
  );
}

function StopLinks({ stop }: { stop: Stop }) {
  const { t } = useLocale();
  const destination = mapDestination(stop);
  const route = canNavigate(destination);
  const web =
    webUrl(stop.url) || (stop.place_id || route ? naverWeb(destination) : null);
  if (!web) return null;
  const search = web.startsWith("https://map.naver.com/p/search/");
  return (
    <div className={placeStyles.directions}>
      <a href={web} target="_blank" rel="noreferrer">
        {search
          ? t("네이버 지도 검색 ↗", "Поиск в Naver ↗")
          : t("지도 열기 ↗", "Открыть карту ↗")}
      </a>
      {route && (
        <details>
          <summary>{t("길찾기", "Маршрут")}</summary>
          <small>
            {t(
              "네이버 지도 앱이 없다면 위의 웹 지도를 이용해 주세요.",
              "Если приложения Naver Map нет, открой карту по ссылке выше.",
            )}
          </small>
          <div>
            {(["walk", "transit", "car"] as const).map((mode) => (
              <button
                type="button"
                key={mode}
                onClick={() => {
                  window.location.href = naverApp(
                    destination,
                    window.location.origin,
                    mode,
                  );
                }}
              >
                {
                  {
                    walk: t("도보", "Пешком"),
                    transit: t("대중교통", "Транспорт"),
                    car: t("자동차", "На машине"),
                  }[mode]
                }
              </button>
            ))}
          </div>
        </details>
      )}
    </div>
  );
}

export function PlanEditor({ panel }: { panel: EditPanel }) {
  const { lang, t, label, categoryLabel, date: pretty } = useLocale();
  const { space, uid, open, refresh, today } = useRoom(),
    p = panel.plan,
    a = useAction();
  const [kind, setKind] = useState<Kind>(p?.kind ?? panel.kind ?? "date"),
    [bucket, setBucket] = useState(Boolean(panel.bucket));
  const [from, setFrom] = useState(p?.start_day || panel.day || today),
    [to, setTo] = useState(p?.end_day || panel.day || today),
    [annual, setAnnual] = useState(p?.annual ?? false);
  const [initial] = useState(() => prepareItinerary(panel, from, lang));
  const [stops, setStops] = useState<Stop[]>(initial.stops),
    [category, setCategory] = useState<Category>(
      p?.category ?? panel.category ?? initial.category,
    );
  const [removingStop, setRemovingStop] = useState<number | null>(null);
  const createId = useRef<string | null>(null);
  const [dirty, setDirty] = useState(initial.hasNew);
  const [syncing, setSyncing] = useState(false);
  const [picking, setPicking] = useState(false);
  const nameFields = useRef<(HTMLInputElement | null)[]>([]);
  const order = useRef<HTMLOListElement>(null);
  function addStops(next: Stop[]) {
    const last = stops.length + next.length - 1;
    const needsName = !next[next.length - 1].name;
    setStops((prev) => [
      ...prev,
      ...next.map((stop) => ({
        ...stop,
        day: bucket ? "" : stop.day || from,
      })),
    ]);
    setDirty(true);
    setRemovingStop(null);
    setPicking(false);
    requestAnimationFrame(() => {
      if (needsName) nameFields.current[last]?.focus();
      else
        (order.current ?? nameFields.current[last])?.scrollIntoView({
          block: "nearest",
        });
    });
  }
  function deleteStop(i: number) {
    setDirty(true);
    setStops((prev) => prev.filter((_, index) => index !== i));
    setRemovingStop(null);
  }
  function setStop(
    i: number,
    key: "name" | "day" | "time" | "url" | "memo",
    value: string,
  ) {
    setRemovingStop(null);
    setStops((s) =>
      s.map((stop, n) => (i === n ? { ...stop, [key]: value } : stop)),
    );
  }
  function move(i: number, n: number) {
    setDirty(true);
    setRemovingStop(null);
    setStops((s) => {
      const result = [...s];
      [result[i], result[i + n]] = [result[i + n], result[i]];
      return result;
    });
  }
  function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    void a.run(async () => {
      const noDay = kind === "date" && bucket;
      const repeats = kind === "anniversary" && annual;
      const end = repeats ? from : to;
      if (!noDay && end < from)
        throw new Error(
          t(
            "마지막 날은 시작일과 같거나 그 뒤여야 해요.",
            "Конец не может быть раньше начала.",
          ),
        );
      const itinerary =
        kind === "date"
          ? stops.map((s) => ({
              ...s,
              name: s.name.trim(),
              url:
                s.url.trim() ||
                (s.lat != null && s.lng != null && !s.place_id
                  ? naverWeb(mapDestination(s))
                  : ""),
              day: noDay ? "" : s.day,
            }))
          : [];
      for (const s of itinerary) {
        if (!s.name)
          throw new Error(
            t("방문할 장소 이름을 입력해 주세요.", "Укажи название места."),
          );
        if (s.url && !webUrl(s.url))
          throw new Error(
            t(
              "지도 링크는 http 또는 https 주소로 입력해 주세요.",
              "Ссылка на карту должна начинаться с http или https.",
            ),
          );
        if (s.day && (s.day < from || s.day > end))
          throw new Error(
            t(
              "방문일은 데이트 기간 안에서 선택해 주세요.",
              "Выбери день в пределах свидания.",
            ),
          );
      }
      const values = {
        title: String(f.get("title")).trim(),
        category: kind === "date" ? category : (p?.category ?? "체험"),
        start_day: noDay ? null : from,
        end_day: noDay ? null : end,
        annual: repeats,
        stops: itinerary,
        memo: String(f.get("memo") || "").trim(),
      };
      if (!values.title)
        throw new Error(t("제목을 입력해 주세요.", "Добавь название."));
      if (!p) createId.current ??= crypto.randomUUID();
      const result = p
        ? await db()
            .from("plans")
            .update(values)
            .eq("id", p.id)
            .eq("revision", p.revision)
            .select("id")
            .maybeSingle()
        : await db()
            .from("plans")
            .insert({
              id: createId.current,
              ...values,
              kind,
              couple_id: space.couple.id,
            })
            .select("id")
            .single();
      // Resolve an ambiguous response using the original client-generated id.
      const saved =
        !p && result.error && createId.current
          ? (check(
              await db()
                .from("plans")
                .select("id")
                .eq("id", createId.current)
                .eq("author_id", uid)
                .maybeSingle(),
            ) ?? check(result))
          : check(result);
      if (!saved)
        throw new Error(
          t(
            "상대가 먼저 수정했어요. 창을 닫고 최신 일정을 다시 열어 주세요.",
            "Планы уже изменились. Закрой окно и открой событие снова.",
          ),
        );
      setSyncing(true);
      await refresh();
      open({
        type: "detail",
        id: saved.id,
        saved: !p || (!p.start_day && !!values.start_day),
        occurrence: values.start_day ?? undefined,
      });
    });
  }
  const editor = (
    <Dialog
      dirty={dirty}
      title={
        p && !p.start_day && !bucket
          ? t("데이트로 잡기", "Назначить свидание")
          : p
            ? t("기록 수정", "Изменить запись")
            : bucket
              ? t("버킷리스트에 담기", "Добавить мечту")
              : t("일정 추가", "Новое событие")
      }
      onClose={() => {
        if (!a.busy) open(p ? { type: "detail", id: p.id } : null);
      }}
    >
      <form
        className="plan-editor"
        onSubmit={save}
        onChange={() => setDirty(true)}
      >
        <div className="stack plan-scroll">
          {!p && !panel.bucket && !initial.hasNew && (
            <Field label={t("일정 종류", "Тип события")}>
              <select
                value={kind}
                onChange={(e) => {
                  setKind(e.target.value as Kind);
                  setBucket(false);
                }}
              >
                {Object.entries(kindName).map(([k, v]) => (
                  <option key={k} value={k}>
                    {label(v)}
                  </option>
                ))}
              </select>
            </Field>
          )}
          {kind === "personal" && (
            <p className="info">
              {t(
                "두 사람이 함께 보는 개인 일정이에요. 서로 수정하거나 삭제할 수 있어요.",
                "Личные планы видны вам обоим. Каждый может их изменить или удалить.",
              )}
            </p>
          )}
          {kind !== "date" && stops.length > 0 && (
            <p className="info">
              {t(
                "작성한 동선을 함께 저장하려면 일정 종류에서 데이트를 선택해 주세요.",
                "Чтобы сохранить маршрут, выбери тип «Свидания».",
              )}
            </p>
          )}
          {initial.hasNew && (
            <p className="info">
              {p
                ? t(
                    "기존 동선 끝에 장소를 담았어요.",
                    "Место добавлено в конец маршрута.",
                  )
                : t(
                    "장소를 동선에 담았어요.",
                    "Место добавлено в маршрут.",
                  )}{" "}
              {bucket
                ? t(
                    "순서와 메모를 확인한 뒤 저장해 주세요.",
                    "Проверь порядок и заметки перед сохранением.",
                  )
                : t(
                    "장소별 방문일과 시간, 메모를 확인한 뒤 저장해 주세요.",
                    "Проверь дату, время и заметки для каждого места.",
                  )}
            </p>
          )}
          {initial.skipped > 0 && (
            <p className="info" role="status">
              {t(
                `이미 동선에 있는 ${initial.skipped}곳은 중복해서 넣지 않았어요.`,
                `Пропущено повторных мест в маршруте — ${initial.skipped}.`,
              )}
            </p>
          )}
          <Field label={t("제목", "Название")}>
            <input
              name="title"
              maxLength={100}
              required
              defaultValue={p?.title ?? initial.title}
              placeholder={
                bucket
                  ? t(
                      "둘이 가고 싶은 곳이나 하고 싶은 일",
                      "Куда пойдём или что сделаем?",
                    )
                  : t("어떤 날인가요?", "Что за событие?")
              }
            />
          </Field>
          {kind === "date" && (
            <Field label={t("분류", "Категория")}>
              <select
                value={category}
                onChange={(e) => setCategory(e.target.value as Category)}
              >
                {categories.map((c) => (
                  <option key={c} value={c}>
                    {categoryLabel(c)}
                  </option>
                ))}
              </select>
            </Field>
          )}
          {kind === "date" && !p?.start_day && (
            <label className="check">
              <input
                type="checkbox"
                checked={bucket}
                onChange={(e) => setBucket(e.target.checked)}
              />
              {t(
                "날짜는 나중에 정하고 버킷리스트에 담기",
                "Добавить в мечты и выбрать дату позже",
              )}
            </label>
          )}
          {!bucket && (
            <>
              <div className="form-grid">
                <Field label={t("시작일", "Начало")}>
                  <input
                    required
                    type="date"
                    value={from}
                    onChange={(e) => {
                      const next = e.target.value;
                      if (from && next && from === to && kind === "date") {
                        setStops((prev) =>
                          prev.map((s) =>
                            s.day === from ? { ...s, day: next } : s,
                          ),
                        );
                      }
                      setFrom(next);
                      if (to === from || to < next) setTo(next);
                    }}
                  />
                </Field>
                {!(kind === "anniversary" && annual) && (
                  <Field label={t("마지막 날", "Конец")}>
                    <input
                      required
                      type="date"
                      min={from}
                      value={to}
                      onChange={(e) => setTo(e.target.value)}
                    />
                  </Field>
                )}
              </div>
              {kind === "anniversary" && (
                <label className="check">
                  <input
                    type="checkbox"
                    checked={annual}
                    onChange={(e) => setAnnual(e.target.checked)}
                  />
                  {t("매년 반복", "Повторять ежегодно")}
                </label>
              )}
            </>
          )}
          {kind === "date" && (
            <div className="stack">
              <div className="section-head">
                <h3>
                  {t("방문 순서", "Маршрут")}{" "}
                  <small>{t("(선택)", "(по желанию)")}</small>
                </h3>
                <button
                  type="button"
                  className="link"
                  disabled={a.busy}
                  onClick={() => setPicking(true)}
                >
                  <Icon name="plus" size={16} />{" "}
                  {t("장소 추가", "Добавить место")}
                </button>
              </div>
              {stops.length > 1 && (
                <ol
                  ref={order}
                  className={placeStyles.order}
                  aria-label={t("방문 순서 변경", "Порядок мест")}
                >
                  {stops.map((s, i) => (
                    <li key={i}>
                      <b>{i + 1}</b>
                      <button
                        type="button"
                        className={placeStyles.jump}
                        onClick={() => nameFields.current[i]?.focus()}
                      >
                        <strong>
                          {s.name || t("장소 이름 입력", "Укажи место")}
                        </strong>
                        {((!bucket && s.day) || s.time) && (
                          <small>
                            {[!bucket && s.day && pretty(s.day), s.time]
                              .filter(Boolean)
                              .join(" · ")}
                          </small>
                        )}
                      </button>
                      <button
                        type="button"
                        className={placeStyles.up}
                        aria-label={t(
                          `${i + 1}번째 장소 위로`,
                          `Передвинуть место ${i + 1} вверх`,
                        )}
                        disabled={!i || a.busy}
                        onClick={() => move(i, -1)}
                      >
                        <Icon name="left" size={18} />
                      </button>
                      <button
                        type="button"
                        className={placeStyles.down}
                        aria-label={t(
                          `${i + 1}번째 장소 아래로`,
                          `Передвинуть место ${i + 1} вниз`,
                        )}
                        disabled={i === stops.length - 1 || a.busy}
                        onClick={() => move(i, 1)}
                      >
                        <Icon name="right" size={18} />
                      </button>
                    </li>
                  ))}
                </ol>
              )}
              {stops.map((s, i) => (
                <fieldset key={i} className="stop-edit">
                  <legend>{t(`${i + 1}번째 장소`, `Место ${i + 1}`)}</legend>
                  {s.place_id && (
                    <small>
                      {t(
                        "이 동선에서 수정해도 저장한 맛집 정보는 그대로예요.",
                        "Изменится только маршрут. Карточка места останется прежней.",
                      )}
                    </small>
                  )}
                  <Field label={t("장소 이름", "Название места")}>
                    <input
                      ref={(el) => {
                        nameFields.current[i] = el;
                      }}
                      required
                      maxLength={100}
                      value={s.name}
                      onChange={(e) => setStop(i, "name", e.target.value)}
                    />
                  </Field>
                  <StopPosition stop={s} />
                  <div className="form-grid">
                    {!bucket && (
                      <Field label={t("방문일", "Дата визита")}>
                        <input
                          type="date"
                          min={from}
                          max={to}
                          value={s.day}
                          onChange={(e) => setStop(i, "day", e.target.value)}
                        />
                      </Field>
                    )}
                    <Field label={t("시간", "Время")}>
                      <input
                        type="time"
                        value={s.time}
                        onChange={(e) => setStop(i, "time", e.target.value)}
                      />
                    </Field>
                  </div>
                  <Field label={t("지도 링크", "Ссылка на карту")}>
                    <input
                      type="url"
                      autoCapitalize="none"
                      autoCorrect="off"
                      placeholder={
                        s.lat != null
                          ? t(
                              "저장하면 지도 링크를 만들어요",
                              "Ссылка появится после сохранения",
                            )
                          : "https://"
                      }
                      value={s.url}
                      onChange={(e) => setStop(i, "url", e.target.value)}
                    />
                  </Field>
                  <Field label={t("장소 메모", "Заметка о месте")}>
                    <input
                      value={s.memo}
                      maxLength={s.place_id ? 1000 : 300}
                      onChange={(e) => setStop(i, "memo", e.target.value)}
                    />
                  </Field>
                  <div className={"mini-actions " + styles.stopActions}>
                    <button
                      type="button"
                      aria-label={t(
                        `${i + 1}번째 장소 삭제`,
                        `Убрать место ${i + 1}`,
                      )}
                      aria-expanded={removingStop === i}
                      className="danger"
                      onClick={() => {
                        if (!Object.values(s).some(Boolean)) deleteStop(i);
                        else setRemovingStop(removingStop === i ? null : i);
                      }}
                    >
                      {t("장소 삭제", "Убрать место")}
                    </button>
                  </div>
                  {removingStop === i && (
                    <div className="confirm">
                      <p>
                        {t(
                          `${i + 1}번째 장소를 동선에서 뺄까요?`,
                          `Убрать место ${i + 1} из маршрута?`,
                        )}
                        {s.place_id &&
                          t(
                            " 저장한 맛집 목록에는 영향을 주지 않아요.",
                            " В сохранённых местах оно останется.",
                          )}
                      </p>
                      <div className={styles.confirmActions}>
                        <button
                          type="button"
                          className="secondary"
                          onClick={() => setRemovingStop(null)}
                        >
                          {t("취소", "Отмена")}
                        </button>
                        <button
                          type="button"
                          className="secondary danger"
                          onClick={() => deleteStop(i)}
                        >
                          {t("장소 빼기", "Убрать")}
                        </button>
                      </div>
                    </div>
                  )}
                </fieldset>
              ))}
              {stops.length > 0 && (
                <button
                  type="button"
                  className="secondary"
                  disabled={a.busy}
                  onClick={() => setPicking(true)}
                >
                  <Icon name="plus" size={16} />{" "}
                  {t("다음 장소 추가", "Добавить ещё место")}
                </button>
              )}
            </div>
          )}
          <Field label={t("메모", "Заметка")}>
            <textarea
              rows={2}
              name="memo"
              maxLength={2000}
              defaultValue={p?.memo}
            />
          </Field>
          <Notice text={a.error} />
        </div>
        <div className="plan-actions">
          {syncing && (
            <small role="status">
              {t(
                "일정을 저장했어요. 최신 내용을 불러오는 중이에요.",
                "Событие сохранено. Обновляем данные.",
              )}
            </small>
          )}
          <button className="primary wide" disabled={a.busy}>
            {a.busy
              ? syncing
                ? t("동기화 중…", "Обновление…")
                : t("저장 중…", "Сохранение…")
              : bucket
                ? t("버킷리스트에 저장", "Сохранить мечту")
                : t("일정 저장", "Сохранить событие")}
          </button>
        </div>
      </form>
    </Dialog>
  );
  return (
    <>
      {editor}
      {picking && (
        <PlacePicker
          stops={stops}
          onAdd={addStops}
          onClose={() => setPicking(false)}
        />
      )}
    </>
  );
}
export function PlanDetail({
  id,
  saved,
  occurrence,
}: {
  id: string;
  saved?: boolean;
  occurrence?: string;
}) {
  const { t, label, categoryLabel, date: pretty } = useLocale();
  const {
    space,
    uid,
    open: showPanel,
    refresh,
    syncError,
    today,
    go,
  } = useRoom();
  const a = useAction(),
    [remove, setRemove] = useState<null | {
      plan_key: string;
      seen_revision: number;
      seen_token: string;
      seen_moments: Record<string, string>;
    }>(null),
    [conflict, setConflict] = useState(false),
    [posted, setPosted] = useState<string>(),
    newMoment = useRef<string | null>(null),
    [draft, setDraft] = useState<string | undefined>();
  const p = space.plans.find((x) => x.id === id);
  const moments = space.moments.filter((m) => m.plan_id === id);
  const snapshot = p && {
    plan_key: id,
    seen_revision: p.revision,
    seen_token: p.change_token,
    seen_moments: Object.fromEntries(
      moments
        .map((m) => [m.id, m.change_token])
        .sort(([a], [b]) => a.localeCompare(b)),
    ),
  };
  const changed =
    !!remove && JSON.stringify(remove) !== JSON.stringify(snapshot);
  useEffect(() => {
    if (changed) {
      setRemove(null);
      setConflict(true);
    }
  }, [changed]);
  const pending = !!syncError && (saved || posted !== undefined);
  const retry = syncError && (
    <div className="info" role="status">
      {pending &&
        (posted !== undefined
          ? t(
              "소감을 저장했어요. 동기화 대기 중이에요.",
              "Впечатление сохранено. Ждём обновления.",
            )
          : t(
              "일정을 저장했어요. 최신 내용을 불러오는 중이에요.",
              "Событие сохранено. Обновляем данные.",
            ))}
      <p>
        {syncError === "permission"
          ? t("조회 권한을 확인해 주세요.", "Проверь права доступа.")
          : t("최신 내용을 불러오지 못했어요.", "Не удалось обновить данные.")}
      </p>
      <button className="secondary" onClick={() => void refresh()}>
        {t("다시 불러오기", "Попробовать снова")}
      </button>
    </div>
  );
  if (!p)
    return (
      <Dialog title={t("일정", "Событие")} onClose={() => showPanel(null)}>
        {retry || <p>{t("이 일정은 삭제됐어요.", "Событие удалено.")}</p>}
      </Dialog>
    );
  const plan = p;
  const placeIds = new Set(
    space.placePlanLinks
      .filter((link) => link.plan_id === id)
      .map((link) => link.place_id),
  );
  const routeIds = new Set(p.stops.map((stop) => stop.place_id));
  const linkedPlaces = space.places.filter(
    (place) => placeIds.has(place.id) && !routeIds.has(place.id),
  );
  const media = space.media.filter((x) =>
      belongsToPlan(x, id, space.linkedPlans),
    ),
    mine = moments.find((x) => x.author_id === uid);
  const dirty = draft !== undefined && draft !== (mine?.body ?? "");
  function open(next: Panel | null) {
    if (a.busy) return;
    if (
      !next ||
      !dirty ||
      window.confirm(
        t(
          "작성 중인 소감을 저장하지 않고 이동할까요?",
          "Перейти дальше без сохранения впечатления?",
        ),
      )
    )
      showPanel(next);
  }
  function saveMoment(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setPosted(undefined);
    const body = String(new FormData(e.currentTarget).get("body") || "").trim();
    void a.run(async () => {
      if (!body)
        throw new Error(
          t("기억에 남은 순간을 입력해 주세요.", "Напиши, что запомнилось."),
        );
      if (mine) {
        const response = await db().rpc("change_my_moment", {
          plan_key: id,
          moment_key: mine.id,
          seen_token: mine.change_token,
          content: body,
        });
        if (response.error || response.data !== "saved") {
          const own = await db()
            .from("moments")
            .select("body")
            .eq("id", mine.id)
            .maybeSingle();
          if (own.data?.body !== body) {
            await refresh();
            throw new Error(
              t(
                "소감이 변경됐거나 저장을 확인하지 못했어요. 다시 확인해 주세요.",
                "Проверь изменения. Сохранение не подтверждено.",
              ),
            );
          }
        }
      } else {
        newMoment.current ??= crypto.randomUUID();
        const result = await db()
          .from("moments")
          .insert({
            id: newMoment.current,
            couple_id: space.couple.id,
            plan_id: id,
            body,
          });
        if (result.error) {
          const own = await db()
            .from("moments")
            .select("body")
            .eq("id", newMoment.current)
            .maybeSingle();
          if (own.data?.body !== body) {
            await refresh();
            throw new Error(
              t(
                "소감 저장을 확인할 수 없어요. 일정을 다시 확인해 주세요.",
                "Не удалось подтвердить сохранение. Проверь событие.",
              ),
            );
          }
        }
      }
      newMoment.current = null;
      setPosted(body);
      setDraft(undefined);
      await refresh();
    });
  }
  return (
    <Dialog
      title={p.title}
      dirty={dirty}
      onClose={() => {
        if (a.busy) return;
        if (saved && p.start_day && !syncError)
          go("calendar", { day: p.start_day });
        else open(null);
      }}
    >
      <div className="stack">
        {retry}
        {saved && !syncError && (
          <div className="saved-info" role="status">
            {p.start_day
              ? t(
                  pretty(p.start_day, true) + "에 저장했어요.",
                  "Сохранено на " + pretty(p.start_day, true),
                )
              : t("버킷리스트에 담았어요.", "Добавлено в мечты.")}
            {p.start_day && (
              <button
                className="link"
                onClick={() => {
                  if (
                    !dirty ||
                    window.confirm(
                      t(
                        "작성 중인 소감을 닫을까요?",
                        "Закрыть черновик впечатления?",
                      ),
                    )
                  )
                    go("calendar", { day: p.start_day! });
                }}
              >
                {t("그날 보기", "К дате")}
              </button>
            )}
          </div>
        )}
        {p.title.length > 14 && (
          <strong className="full-title">{p.title}</strong>
        )}
        <div className="detail-tags">
          <span className={"kind " + p.kind}>{label(kindName[p.kind])}</span>
          {p.kind === "date" && p.category !== "데이트" && (
            <span className="mini-pill">{categoryLabel(p.category)}</span>
          )}
          <small>
            {t("", "Автор · ")}
            {space.members.find((m) => m.user_id === p.author_id)?.nickname}
            {t(" 작성", "")}
          </small>
        </div>
        <p className="detail-date">
          {p.start_day
            ? pretty(p.annual && occurrence ? occurrence : p.start_day, true) +
              (p.end_day !== p.start_day
                ? " – " + pretty(p.end_day!, true)
                : "")
            : t("아직 날짜를 정하지 않았어요.", "Дата пока не выбрана.")}
          {p.annual
            ? t(
                " · 매년 반복 · 최초 " + pretty(p.start_day!, true),
                " · Каждый год · Впервые " + pretty(p.start_day!, true),
              )
            : ""}
        </p>
        {p.memo && <p className="preserve">{p.memo}</p>}
        {linkedPlaces.length > 0 && (
          <Section title={t("연결된 맛집", "Связанные места")}>
            <ul className={styles.linkedPlaces}>
              {linkedPlaces.map((place) => (
                <li key={place.id}>
                  <span className="mini-pill">{label(place.category)}</span>
                  <div>
                    <strong>{place.name}</strong>
                    {place.address && <small>{place.address}</small>}
                  </div>
                </li>
              ))}
            </ul>
          </Section>
        )}
        {p.stops.length > 0 && (
          <ol className="route">
            {p.stops.map((s, i) => (
              <li key={i}>
                <b>{i + 1}</b>
                <div>
                  <strong>{s.name}</strong>
                  {s.place_id && placeIds.has(s.place_id) && (
                    <small>{t("연결된 맛집", "Связанное место")}</small>
                  )}
                  <small>
                    {[s.day ? pretty(s.day) : "", s.time]
                      .filter(Boolean)
                      .join(" · ")}
                  </small>
                  {s.memo && <p>{s.memo}</p>}
                  <StopPosition stop={s} />
                  <StopLinks stop={s} />
                </div>
              </li>
            ))}
          </ol>
        )}
        <div className="row-actions">
          {!p.start_day && (
            <button
              className="primary"
              onClick={() => open({ type: "edit", plan: p, day: today })}
            >
              {t("데이트로 잡기", "Назначить свидание")}
            </button>
          )}
          <button
            className="secondary"
            onClick={() =>
              open({ type: "edit", plan: p, bucket: !p.start_day })
            }
          >
            {t("수정", "Изменить")}
          </button>
          <button
            className="link danger"
            disabled={!!syncError || a.busy || !snapshot?.seen_token}
            onClick={() => {
              setConflict(false);
              setRemove(remove ? null : (snapshot ?? null));
            }}
          >
            {t("삭제", "Удалить")}
          </button>
        </div>
        {(conflict || changed) && (
          <p className="error" role="alert">
            {t(
              "일정이나 소감이 바뀌었어요. 다시 확인해 주세요.",
              "Событие или впечатления изменились. Проверь ещё раз.",
            )}
          </p>
        )}
        {remove && !changed && (
          <div className="confirm">
            <p>
              {p.annual
                ? t(
                    "매년 반복되는 이 기념일을 모두 삭제할까요?",
                    "Удалить все повторы этой даты?",
                  )
                : p.start_day
                  ? t(
                      "이 일정을 두 사람의 목록에서 삭제할까요?",
                      "Удалить событие у вас обоих?",
                    )
                  : t(
                      "이 버킷리스트 항목을 두 사람의 목록에서 삭제할까요?",
                      "Удалить желание у вас обоих?",
                    )}
              {p.kind === "date" &&
                t(
                  " 삭제할 소감 " + moments.length + "개.",
                  " Впечатлений к удалению — " + moments.length + ".",
                )}
              {p.kind === "date" &&
                t(
                  " 사진과 영상은 앨범에 남아요.",
                  " Фото и видео останутся в альбоме.",
                )}
            </p>
            <div className={styles.confirmActions}>
              <button
                className="secondary"
                disabled={a.busy}
                onClick={() => setRemove(null)}
              >
                {t("취소", "Отмена")}
              </button>
              <button
                className="secondary danger"
                disabled={a.busy}
                onClick={() =>
                  void a.run(async () => {
                    const { data, error } = await db().rpc(
                      "delete_seen_plan",
                      remove,
                    );
                    setRemove(null);
                    if (data === "denied" || error?.code === "42501")
                      throw new Error(
                        t("삭제 권한이 없어요.", "Нет прав на удаление."),
                      );
                    if (error)
                      throw new Error(
                        t(
                          "삭제 여부를 확인하지 못했어요. 다시 불러와 주세요.",
                          "Не удалось проверить удаление. Обнови данные.",
                        ),
                      );
                    if (data === "changed") setConflict(true);
                    await refresh();
                    if (data === "deleted") showPanel(null);
                    else if (data !== "changed")
                      throw new Error(
                        t("이미 삭제된 일정이에요.", "Событие уже удалено."),
                      );
                  })
                }
              >
                {a.busy
                  ? t("삭제 중…", "Удаление…")
                  : p.start_day
                    ? t("일정 삭제", "Удалить событие")
                    : t("항목 삭제", "Удалить")}
              </button>
            </div>
          </div>
        )}
        {p.kind === "date" && p.start_day && (
          <>
            <Section
              title={t("데이트 앨범", "Альбом встречи")}
              action={
                <button
                  className="link"
                  onClick={() => open({ type: "upload", plan })}
                >
                  <Icon name="plus" size={16} />{" "}
                  {t("사진·영상 추가", "Добавить файлы")}
                </button>
              }
            >
              {!space.mediaLoaded ? (
                <p role="status">
                  {t("데이트 앨범을 불러오는 중…", "Загружаем альбом…")}
                </p>
              ) : media.length ? (
                <div className="recent-grid">
                  {media.map((m) => (
                    <div key={m.id} className="recent-item">
                      <MediaTile
                        item={m}
                        open={() =>
                          open({
                            type: "media",
                            media: m,
                            ids: media.map((x) => x.id),
                            returnPlanId: p.id,
                          })
                        }
                      />
                      <button
                        className="link"
                        onClick={() =>
                          open({
                            type: "media",
                            media: m,
                            ids: media.map((x) => x.id),
                            returnPlanId: p.id,
                          })
                        }
                      >
                        {t("사진·영상 상세", "Подробнее")}
                      </button>
                    </div>
                  ))}
                </div>
              ) : (
                <Empty
                  icon="camera"
                  title={t(
                    "이 데이트의 첫 사진을 남겨요",
                    "Добавь первое фото этой встречи",
                  )}
                  action={
                    <button
                      className="link"
                      onClick={() => open({ type: "upload", plan })}
                    >
                      {t("사진·영상 올리기", "Загрузить фото и видео")}
                    </button>
                  }
                />
              )}
            </Section>
            <Section title={t("우리의 한 줄 소감", "Наши впечатления")}>
              {moments.map((m) => (
                <div key={m.id} className="moment-row">
                  <small>
                    {space.members.find((x) => x.user_id === m.author_id)
                      ?.nickname || t("우리", "Мы")}
                  </small>
                  <span>{m.body}</span>
                </div>
              ))}
              {posted !== undefined && a.busy && !syncError && (
                <p role="status">
                  {t(
                    "소감을 저장했어요. 최신 내용을 불러오는 중이에요.",
                    "Впечатление сохранено. Обновляем данные.",
                  )}
                </p>
              )}
              {posted !== undefined &&
                !a.busy &&
                !syncError &&
                mine?.body === posted && (
                  <p role="status">
                    {t("한 줄 소감을 남겼어요.", "Впечатление сохранено.")}
                  </p>
                )}
              <form className="stack" onSubmit={saveMoment}>
                <Field label={t("나의 한 줄", "Мои впечатления")}>
                  <textarea
                    key={mine?.id ?? "new"}
                    required
                    name="body"
                    maxLength={240}
                    disabled={a.busy}
                    value={
                      draft ??
                      (pending ? posted : undefined) ??
                      mine?.body ??
                      ""
                    }
                    onChange={(e) => setDraft(e.target.value)}
                    placeholder={t(
                      "어떤 순간이 가장 기억에 남았나요?",
                      "Что запомнилось больше всего?",
                    )}
                    rows={2}
                  />
                </Field>
                <button
                  className="secondary"
                  disabled={a.busy || !dirty || pending}
                >
                  {a.busy
                    ? t("처리 중…", "Сохранение…")
                    : mine
                      ? t("내 소감 수정", "Изменить")
                      : t("내 소감 남기기", "Поделиться впечатлением")}
                </button>
              </form>
            </Section>
          </>
        )}
        <Notice text={a.error} />
      </div>
    </Dialog>
  );
}
