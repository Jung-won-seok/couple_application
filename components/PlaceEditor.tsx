"use client";

import { useLocale } from "./Language";
import { placeText, placeMessage } from "../lib/placeMessages";
import { useEffect, useRef, useState } from "react";
import { placeCategories, type Place } from "../lib/model";
import { movePlace, savePlace, type PlaceInput } from "../lib/placeActions";
import {
  naverLink,
  parseNaverShare,
  parsePin,
  type NaverImport,
} from "../lib/naver";
import {
  comparePlaceDraft,
  nearbyDuplicate,
  located,
  cities,
  type Viewport,
  type Point,
} from "../lib/places";
import { validPoint } from "../lib/mapGeometry";
import { useRoom } from "./room";
import { Dialog, Field, Icon, Notice, useAction } from "./ui";
import { categoryIcons, PlaceMap } from "./PlaceMap";
import { linkedPlace, PlaceImport } from "./PlaceImport";
import css from "./PlaceEditor.module.css";

export type EditorMode = "direct" | "link" | "pin" | "move";

type Props = {
  view: Viewport;
  original?: Place;
  mode?: EditorMode;
  /** A pin explicitly chosen by the user, never a search result. */
  point?: Point;
  onDuplicate?: (place: Place) => void;
  saved: (place: Place) => void;
  close: () => void;
};

function initial(p?: Place, point?: Point): PlaceInput {
  return {
    name: p?.name ?? "",
    address: p?.address ?? "",
    category: p?.category ?? "맛집",
    lat: p?.lat ?? point?.lat ?? null,
    lng: p?.lng ?? point?.lng ?? null,
    naver_url: p?.naver_url ?? "",
    menu: p?.menu ?? "",
    price: p?.price ?? "",
    memo: p?.memo ?? "",
    visited_on: p?.visited_on ?? null,
    revisit: p?.revisit ?? false,
  };
}

function atPin({ lat, lng }: Point): Viewport {
  return { center: { lat, lng }, zoom: 17 };
}

function shifted(a: Point, b: Point) {
  return Math.abs(a.lat - b.lat) + Math.abs(a.lng - b.lng) > 0.000001;
}

function ManualPoint({
  busy,
  select,
}: {
  busy: boolean;
  select: (point: Point) => void;
}) {
  const tr = placeText(useLocale().lang);
  const [lat, setLat] = useState("");
  const [lng, setLng] = useState("");
  const point = { lat: Number(lat), lng: Number(lng) };
  const complete = !!lat.trim() && !!lng.trim();
  const valid =
    complete &&
    [lat, lng].every((value) => /^-?\d{1,3}(?:\.\d+)?$/.test(value.trim())) &&
    validPoint(point);
  return (
    <details className={css.manual}>
      <summary>{tr("고급 옵션 · 위도와 경도 직접 입력")}</summary>
      <div className={css.coordinates}>
        <Field label={tr("위도")}>
          <input
            inputMode="decimal"
            placeholder="36.35042"
            value={lat}
            onChange={(e) => setLat(e.target.value)}
          />
        </Field>
        <Field label={tr("경도")}>
          <input
            inputMode="decimal"
            placeholder="127.38455"
            value={lng}
            onChange={(e) => setLng(e.target.value)}
          />
        </Field>
      </div>
      {complete && !valid && (
        <p role="alert">{tr("지도로 표시할 수 있는 좌표를 입력해 주세요.")}</p>
      )}
      <button
        className="link"
        disabled={busy || !valid}
        onClick={() => select(point)}
      >
        {tr("입력한 좌표 선택")}
      </button>
    </details>
  );
}

function PinPicker({
  view,
  previous,
  moving,
  skip,
  busy,
  error,
  select,
  cancel,
}: {
  view: Viewport;
  previous?: Point;
  moving?: string;
  skip?: () => void;
  busy: boolean;
  error: string;
  select: (point: Point) => void;
  cancel: () => void;
}) {
  const tr = placeText(useLocale().lang);
  const [map, setMap] = useState(view);
  const [ready, setReady] = useState(false);
  const [settled, setSettled] = useState(false);
  const [manual, setManual] = useState<Point>();
  const start = previous ? atPin(previous) : view;
  const changed = shifted(start.center, map.center);
  function change(center: Point, zoom: number) {
    if (shifted(center, map.center)) {
      setManual(undefined);
    }
    setMap({ center, zoom });
  }
  function reset() {
    setMap(start);
    setManual(undefined);
  }
  return (
    <div className={css.picker}>
      {moving && <strong className={css.place}>{moving}</strong>}
      <p className={css.guide}>
        {tr("지도를 누르거나 움직여 가운데 핀을 맞춰 주세요.")}
      </p>
      <div className={css.jumps}>
        {Object.entries(cities).map(([city, center]) => (
          <button
            key={city}
            disabled={!ready || busy}
            onClick={() => {
              setMap({ center, zoom: 13 });
              setManual(undefined);
            }}
          >
            {tr(city as keyof typeof cities)}
          </button>
        ))}
        <button
          disabled={busy || (!changed && map.zoom === start.zoom && !manual)}
          onClick={reset}
        >
          {previous ? tr("원래 위치로") : tr("처음 위치로")}
        </button>
      </div>
      <div className={css.map}>
        <PlaceMap
          {...map}
          places={[]}
          picking
          originalPoint={previous}
          onView={change}
          onReady={setReady}
          onSettledChange={setSettled}
          onSelect={() => {}}
        />
      </div>
      {previous && (
        <p className={css.hint}>
          {changed
            ? tr("기존 위치는 흐린 핀, 새 위치는 가운데 핀이에요.")
            : tr("현재 저장된 위치예요.")}
        </p>
      )}
      <ManualPoint
        busy={busy}
        select={(point) => {
          if (moving) {
            setManual(point);
            setMap(atPin(point));
          } else select(point);
        }}
      />
      <div className={css.footer}>
        <Notice text={error} />
        {!ready && skip && (
          <button className="link" onClick={skip}>
            {tr("핀 없이 목록에 저장하기")}
          </button>
        )}
        <div className={css.actions}>
          <button className="secondary" disabled={busy} onClick={cancel}>
            {tr("취소")}
          </button>
          <button
            className="primary"
            disabled={
              busy ||
              ((!ready || !settled) && !manual) ||
              (!!moving && !!previous && !changed)
            }
            onClick={() => select(manual ?? map.center)}
          >
            <Icon name="date" size={17} />
            {busy ? tr("저장 중…") : moving ? tr("위치 변경 확정") : tr("이 위치로 선택")}
          </button>
        </div>
      </div>
    </div>
  );
}

function ShareLink({
  value,
  update,
  locate,
  pinned,
}: {
  value: string;
  update: (value: string) => void;
  locate: (point: Point) => void;
  pinned: boolean;
}) {
  const tr = placeText(useLocale().lang);
  const link = naverLink(value);
  const suggested = parsePin(value);
  const invalid = !!value.trim() && !link;
  return (
    <div className={css.share}>
      <Field label={tr("네이버지도 공유 링크 (선택)")}>
        <input
          type="url"
          inputMode="url"
          placeholder="https://naver.me/…"
          autoCapitalize="off"
          autoCorrect="off"
          maxLength={2048}
          value={value}
          aria-invalid={invalid}
          onPaste={(event) => {
            // The optional link field must not overwrite an edited pin or name.
            const share = parseNaverShare(
              event.clipboardData.getData("text/plain"),
            );
            if (share?.url) {
              event.preventDefault();
              update(share.url);
            }
          }}
          onChange={(e) => update(e.target.value)}
        />
      </Field>
      {invalid && (
        <p role="alert" className="error">
          {tr("네이버지도에서 복사한 https 링크를 확인해 주세요.")}
        </p>
      )}
      {link && !pinned && !suggested && (
        <p className={css.hint}>
          {tr("링크와 이름만으로 목록에 저장할 수 있어요. 지도에 표시하려면 핀을 찍어 주세요.")}
        </p>
      )}
      {suggested && (
        <button className="link" onClick={() => locate(suggested)}>
          {tr("링크 위치 확인하기")} <Icon name="right" size={16} />
        </button>
      )}
    </div>
  );
}

export function PlaceEditor({
  view,
  original,
  mode = "direct",
  point,
  onDuplicate,
  saved,
  close,
}: Props) {
  const { lang, t } = useLocale();
  const tr = placeText(lang);
  const { space, today, refresh } = useRoom();
  const [base, setBase] = useState(original);
  const initialData = initial(base, point);
  const [data, set] = useState(initialData);
  const [id] = useState(() => base?.id ?? crypto.randomUUID());
  const moving = mode === "move" ? base : undefined;
  const [picker, pick] = useState<Viewport | null>(() => {
    if (moving) return located(moving) ? atPin(moving) : view;
    return !located(data) && mode === "pin" ? view : null;
  });
  const [warn, setWarning] = useState<Place>();
  const [fromForm, setFromForm] = useState(false);
  const [importing, setImporting] = useState(mode === "link");
  const [imported, setImported] = useState<NaverImport>();
  const [extra, setExtra] = useState(false);
  const formRef = useRef<HTMLDivElement>(null);
  const nameRef = useRef<HTMLInputElement>(null);
  const action = useAction();
  const hasReviews = space.placeReviews.some((r) => r.place_id === id);
  const link = naverLink(data.naver_url);
  const invalid = !!data.naver_url.trim() && !link;
  const badDate =
    data.visited_on !== null && (!data.visited_on || data.visited_on > today);
  const canSave = !!data.name.trim() && !action.busy && !invalid && !badDate;
  const pinned = located(data);
  const dirty = JSON.stringify(initialData) !== JSON.stringify(data);
  const [resolved, setResolved] = useState(false);
  const latest =
    base &&
    space.places.find((p) => p.id === base.id && p.revision !== base.revision);
  const comparison =
    latest && action.error && !resolved && !moving
      ? comparePlaceDraft(initialData, data, initial(latest))
      : undefined;
  function reconcile(next: PlaceInput) {
    if (!latest) return;
    setBase(latest);
    set(next);
    setWarning(undefined);
    setResolved(true);
    setExtra(true);
  }
  useEffect(() => {
    if (action.error && base && !resolved) void refresh();
  }, [action.error, base, resolved, refresh]);

  useEffect(() => {
    const form = formRef.current;
    if (!form) return;
    const dialog = form.closest("dialog");
    if (dialog) dialog.scrollTop = 0;
    if (!picker && !base && mode !== "link" && !nameRef.current?.value) {
      nameRef.current?.focus({ preventScroll: true });
    }
  }, [picker, base, mode, importing]);

  function chooseLocation(view: Viewport) {
    setFromForm(true);
    pick(view);
  }
  function update(fields: Partial<PlaceInput>) {
    set((draft) => ({ ...draft, ...fields }));
    setWarning(undefined);
  }
  function accept(source: NaverImport, adjust: boolean) {
    // A new search term for the same shared URL may suggest a different
    // name. Keep the user's edits while they re-check the location.
    const same =
      imported &&
      source.url === imported.url &&
      (!!source.url ||
        (source.name === imported.name && source.address === imported.address));
    if (
      !same &&
      imported &&
      dirty &&
      !window.confirm(tr("작성 중인 내용을 새 공유 링크로 교체할까요?"))
    )
      return;
    const next = same ? data : initial();
    const preservePin = same && pinned && adjust;
    const selected = preservePin ? data : source.point;
    update({
      ...next,
      name: same && data.name !== imported.name ? data.name : source.name,
      address:
        same && data.address !== imported.address ? data.address : source.address,
      naver_url: source.url,
      lat: selected?.lat ?? null,
      lng: selected?.lng ?? null,
    });
    setImported(source);
    setImporting(false);
    if (adjust) chooseLocation(preservePin ? atPin(data) : view);
  }
  function select({ lat, lng }: Point) {
    if (moving) {
      void action.run(async () => {
        const place = await movePlace(moving, { lat, lng });
        await refresh();
        saved(place);
      });
    } else {
      update({ lat, lng });
      pick(null);
    }
  }
  function submit() {
    if (!canSave || picker) return;
    const values = {
      ...data,
      naver_url: link ?? "",
      name: data.name.trim(),
      address: data.address.trim(),
      price: data.price.trim(),
      menu: data.menu.trim(),
      memo: data.memo.trim(),
    };
    const duplicate =
      linkedPlace(space.places, parseNaverShare(values.naver_url), id) ??
      nearbyDuplicate(space.places, values, id);
    if (duplicate && duplicate.id !== warn?.id) {
      setWarning(duplicate);
      return;
    }
    setResolved(false);
    void action.run(async () => {
      const place = await savePlace(values, space.couple.id, id, base);
      await refresh();
      saved(place);
    });
  }

  const title = moving
    ? tr("핀 위치 변경")
    : picker
      ? tr("지도에서 핀 찍기")
      : base
        ? tr("장소 수정")
        : mode === "link"
          ? importing
            ? tr("네이버지도에서 가져오기")
            : tr("가져온 장소 확인")
          : tr("맛집 저장");
  const share = (
    <ShareLink
      value={data.naver_url}
      update={(naver_url) => update({ naver_url })}
      locate={(p) => chooseLocation(atPin(p))}
      pinned={pinned}
    />
  );
  const status = data.revisit
    ? "또 가고 싶어요"
    : data.visited_on !== null
      ? "다녀왔어요"
      : "가고 싶어요";
  const cancel = () => {
    if (action.busy) return;
    if (picker && fromForm) pick(null);
    else close();
  };
  const allowSkip = !moving && !fromForm && !pinned;

  return (
    <Dialog
      title={title}
      onClose={cancel}
      dirty={!action.busy && !picker && dirty}
    >
      <div ref={formRef} aria-busy={action.busy} inert={action.busy}>
        {mode === "link" && (
          <PlaceImport
            active={importing}
            onDuplicate={onDuplicate}
            onContinue={accept}
            onCancel={() => (imported ? setImporting(false) : close())}
          />
        )}
        {importing ? null : picker ? (
          <PinPicker
            view={picker}
            previous={pinned ? { lat: data.lat, lng: data.lng } : undefined}
            moving={moving?.name}
            skip={allowSkip ? () => pick(null) : undefined}
            busy={action.busy}
            error={action.error}
            select={select}
            cancel={cancel}
          />
        ) : (
          <div className={css.form} data-import={mode === "link"}>
            {mode === "link" && (
              <div className={css.source}>
                <button className="link" onClick={() => setImporting(true)}>
                  <Icon name="left" size={16} /> {tr("다른 장소 선택")}
                </button>
                {link && (
                  <a
                    href={link}
                    className="link"
                    target="_blank"
                    rel="noreferrer"
                  >
                    {tr("원본 링크 ↗")}
                  </a>
                )}
              </div>
            )}
            {mode === "link" && pinned && (
              <div className={css.preview}>
                <PlaceMap
                  {...atPin(data)}
                  locked
                  locate={false}
                  marker="search"
                  originalPoint={{ lat: data.lat, lng: data.lng }}
                  places={[]}
                  onView={() => {}}
                  onSelect={() => {}}
                />
              </div>
            )}
            <Field label={tr("장소명")}>
              <input
                ref={nameRef}
                value={data.name}
                onChange={(e) => update({ name: e.target.value })}
                required
                maxLength={100}
                enterKeyHint="done"
                placeholder={tr("가게 이름을 적어 주세요")}
                onKeyDown={(event) => {
                  // Korean IME confirmation must not submit or bypass a duplicate warning.
                  if (
                    event.key !== "Enter" ||
                    event.nativeEvent.isComposing ||
                    event.nativeEvent.keyCode === 229 ||
                    event.repeat
                  )
                    return;
                  event.preventDefault();
                  if (!base && !warn) submit();
                }}
              />
            </Field>
            {mode === "link" && !!data.address && (
              <p className={css.address}>{data.address}</p>
            )}
            <div className={css.location} data-pinned={pinned}>
              <Icon name="date" />
              <div>
                <strong>{pinned ? tr("핀 위치 선택 완료") : tr("위치 미지정")}</strong>
                <p>{pinned ? tr("지도와 목록에 표시돼요") : tr("목록에만 저장돼요")}</p>
              </div>
              <button
                className="link"
                onClick={() => chooseLocation(pinned ? atPin(data) : view)}
              >
                {pinned ? tr("위치 변경") : tr("핀 찍기")}
              </button>
              {pinned && (
                <button
                  aria-label={tr("핀 제거")}
                  className="icon-btn"
                  onClick={() => update({ lat: null, lng: null })}
                >
                  <Icon name="close" size={17} />
                </button>
              )}
            </div>
            <div>
              <h3>{tr("카테고리")}</h3>
              <div className={css.options}>
                {placeCategories.map((category) => (
                  <button
                    aria-pressed={data.category === category}
                    key={category}
                    onClick={() => update({ category })}
                  >
                    <svg
                      viewBox="0 0 24 24"
                      width="21"
                      height="21"
                      fill="none"
                      stroke="currentColor"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      strokeWidth="1.8"
                      aria-hidden="true"
                    >
                      <path d={categoryIcons[category]} />
                    </svg>
                    {tr(category)}
                  </button>
                ))}
              </div>
            </div>
            <details
              className={css.extra}
              open={extra}
              onToggle={(e) => setExtra(e.currentTarget.open)}
            >
              <summary>
                <span>{tr("추가 정보")}</span>
                <small>{tr("주소 · 메뉴 · 메모 · 방문 기록")}</small>
                <Icon name="right" size={18} />
              </summary>
              <div className={css.fields}>
                {mode !== "link" && share}
                <Field label={tr("주소 (선택)")}>
                  <input
                    value={data.address}
                    maxLength={240}
                    onChange={(e) => update({ address: e.target.value })}
                  />
                </Field>
                <Field label={tr("대표 메뉴 (선택)")}>
                  <input
                    value={data.menu}
                    maxLength={120}
                    onChange={(e) => update({ menu: e.target.value })}
                  />
                </Field>
                <Field label={tr("예상 가격대 (선택)")}>
                  <input
                    value={data.price}
                    maxLength={60}
                    placeholder={tr("예) 1인 1~2만 원")}
                    onChange={(e) => update({ price: e.target.value })}
                  />
                </Field>
                <Field label={tr("메모 (선택)")}>
                  <textarea
                    value={data.memo}
                    rows={3}
                    maxLength={1000}
                    onChange={(e) => update({ memo: e.target.value })}
                    placeholder={tr("함께 먹고 싶은 메뉴나 기억할 것")}
                  />
                </Field>
                <Field label={tr("방문 상태")}>
                  <select
                    value={status}
                    onChange={(e) =>
                      update({
                        visited_on:
                          e.target.value === "가고 싶어요"
                            ? null
                            : data.visited_on || today,
                        revisit: e.target.value === "또 가고 싶어요",
                      })
                    }
                  >
                    <option value="가고 싶어요" disabled={hasReviews}>{tr("가고 싶어요")}</option>
                    <option value="다녀왔어요">{tr("다녀왔어요")}</option>
                    <option value="또 가고 싶어요">{tr("또 가고 싶어요")}</option>
                  </select>
                </Field>
                {data.visited_on !== null && (
                  <Field label={tr("방문일")}>
                    <input
                      type="date"
                      value={data.visited_on}
                      max={today}
                      onChange={(e) => update({ visited_on: e.target.value })}
                    />
                  </Field>
                )}
                {hasReviews && (
                  <p className={css.hint}>
                    {tr("후기가 남아 있으면 방문 기록을 지울 수 없어요.")}
                  </p>
                )}
              </div>
            </details>
            <div className={css.footer}>
              {warn && (
                <div className={css.duplicate} role="alert">
                  <p>
                    {tr("비슷한 장소가 있어요.")} <strong>{warn.name}</strong>{" "}
                    {warn.address}
                  </p>
                  {onDuplicate && (
                    <button
                      className="link"
                      onClick={() => {
                        if (
                          !dirty ||
                          window.confirm(
                            tr("작성 중인 내용을 버리고 기존 장소를 볼까요?"),
                          )
                        )
                          onDuplicate(warn);
                      }}
                    >
                      {tr("기존 장소 보기")}
                    </button>
                  )}
                  <button
                    className="link"
                    onClick={() => setWarning(undefined)}
                  >
                    {tr("다시 확인")}
                  </button>
                </div>
              )}
              {badDate && (
                <p role="alert" className="error">
                  {tr("추가 정보에서 오늘 또는 그 이전의 방문일을 골라 주세요.")}
                </p>
              )}
              {invalid && mode !== "link" && (
                <p className="error">
                  {tr("추가 정보에서 공유 링크를 확인해 주세요.")}
                </p>
              )}
              {!resolved && <Notice text={action.error} />}
              {comparison && (
                <div className={css.compare}>
                  {comparison.conflicts.length ? (
                    <>
                      <p>
                        {t(
                          "둘 다 수정한 항목은 " + comparison.conflicts.join(" · ") + "예요. 어느 내용을 남길까요?",
                          "Вы оба изменили эти поля — " + comparison.conflicts.map((field) => placeMessage(lang, field)).join(" · ") + ". Что оставить?",
                        )}
                      </p>
                      <button
                        className="secondary"
                        onClick={() => reconcile(comparison.mine)}
                      >
                        {tr("내 입력 유지")}
                      </button>
                      <button
                        className="secondary"
                        onClick={() => reconcile(comparison.theirs)}
                      >
                        {tr("상대 변경 유지")}
                      </button>
                    </>
                  ) : (
                    <button
                      className="secondary wide"
                      onClick={() => reconcile(comparison.mine)}
                    >
                      {tr("내 입력과 최신 내용 합치기")}
                    </button>
                  )}
                  <p>{tr("다른 항목은 합쳐져요. 내용을 확인한 다음 저장해 주세요.")}</p>
                </div>
              )}
              {resolved && (
                <p className={css.hint} role="status">
                  {tr("최신 내용과 합쳤어요. 확인 후 수정 완료를 눌러 주세요.")}
                </p>
              )}
              <button
                className="primary wide"
                disabled={!canSave || !!comparison}
                onClick={submit}
              >
                {action.busy
                  ? tr("저장 중…")
                  : warn
                    ? tr("그래도 저장")
                    : base
                      ? tr("수정 완료")
                      : mode === "link"
                        ? pinned
                          ? tr("우리 맛집 지도에 저장")
                          : tr("목록에만 저장")
                        : tr("저장하기")}
              </button>
            </div>
          </div>
        )}
      </div>
    </Dialog>
  );
}
