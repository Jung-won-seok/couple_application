"use client";
import { useState } from "react";
import { placeCategories, type Place } from "../lib/model";
import { savePlace, type PlaceInput } from "../lib/placeActions";
import { naverLink, parsePin } from "../lib/naver";
import {
  nearbyDuplicate,
  located,
  cities,
  type Viewport,
  type Point,
} from "../lib/places";
import { useRoom } from "./room";
import { Dialog, Field, Icon, Notice, useAction } from "./ui";
import { PlaceMap } from "./PlaceMap";
import css from "./Places.module.css";

function initial(p?: Place): PlaceInput {
  return {
    name: p?.name ?? "",
    address: p?.address ?? "",
    category: p?.category ?? "맛집",
    lat: p?.lat ?? null,
    lng: p?.lng ?? null,
    naver_url: p?.naver_url ?? "",
    menu: p?.menu ?? "",
    price: p?.price ?? "",
    memo: p?.memo ?? "",
    visited_on: p?.visited_on ?? null,
    revisit: p?.revisit ?? false,
  };
}

function ManualPoint({ select }: { select: (point: Point) => void }) {
  const [lat, a] = useState(""),
    [lng, b] = useState("");
  const point = { lat: Number(lat), lng: Number(lng) };
  return (
    <details className={css.manual}>
      <summary>위도와 경도 직접 입력</summary>
      <div className={css.coordinates}>
        <Field label="위도">
          <input
            inputMode="decimal"
            placeholder="36.35042"
            value={lat}
            onChange={(e) => a(e.target.value)}
          />
        </Field>
        <Field label="경도">
          <input
            inputMode="decimal"
            placeholder="127.38455"
            value={lng}
            onChange={(e) => b(e.target.value)}
          />
        </Field>
      </div>
      <button
        type="button"
        className="link"
        disabled={!lat.trim() || !lng.trim() || !located(point)}
        onClick={() => select(point)}
      >
        입력한 좌표 선택
      </button>
    </details>
  );
}
type Props = {
  view: Viewport;
  original?: Place;
  saved: (p: Place) => void;
  close: () => void;
};
export function PlaceEditor({ view, original, saved, close }: Props) {
  const { space, today, notify, refresh } = useRoom();
  const [data, set] = useState(() => initial(original));
  const [id] = useState(() => original?.id ?? crypto.randomUUID());
  const [map, change] = useState<Viewport>(() =>
    located(data)
      ? { center: { lat: data.lat, lng: data.lng }, zoom: 17 }
      : view,
  );
  const [picking, pick] = useState(!located(data));
  const [ready, setReady] = useState(false);
  const [moved, move] = useState(false);
  const [warn, confirm] = useState<Place>();
  const action = useAction();
  const hasReviews = space.placeReviews.some((r) => r.place_id === id);
  const link = naverLink(data.naver_url);
  const suggested = parsePin(data.naver_url);
  const invalid = !!data.naver_url.trim() && !link;
  function update(fields: Partial<PlaceInput>) {
    set({ ...data, ...fields });
    confirm(undefined);
  }
  function select(point: Point) {
    update({ lat: point.lat, lng: point.lng });
    pick(false);
    move(false);
  }
  function focus(center: Point, zoom = 17) {
    change({ center, zoom });
    pick(true);
    move(true);
  }
  async function submit() {
    if (invalid || !data.name.trim() || moved) return;
    const values = {
      ...data,
      naver_url: link ?? "",
      name: data.name.trim(),
      address: data.address.trim(),
      price: data.price.trim(),
      menu: data.menu.trim(),
      memo: data.memo.trim(),
    };
    const duplicate = nearbyDuplicate(space.places, values, id);
    if (duplicate && duplicate.id !== warn?.id) {
      confirm(duplicate);
      return;
    }
    await action.run(async () => {
      const p = await savePlace(values, space.couple.id, id, original);
      await refresh();
      notify(original ? "장소를 수정했어요." : "우리 맛집 지도에 저장했어요.");
      saved(p);
    });
  }
  const status = data.revisit
    ? "또 가고 싶어요"
    : data.visited_on
      ? "다녀왔어요"
      : "가고 싶어요";
  return (
    <Dialog
      title={original ? "장소 수정" : "맛집 저장"}
      onClose={() => {
        if (!action.busy) close();
      }}
      dirty={JSON.stringify(initial(original)) !== JSON.stringify(data)}
    >
      <div className={css.form}>
        <Field label="장소명">
          <input
            value={data.name}
            onChange={(e) => update({ name: e.target.value })}
            required
            maxLength={100}
            placeholder="가게 이름을 적어 주세요"
          />
        </Field>
        <Field label="네이버지도 공유 링크 (선택)">
          <input
            type="url"
            inputMode="url"
            placeholder="https://naver.me/…"
            autoCapitalize="off"
            maxLength={2048}
            value={data.naver_url}
            onPaste={(event) => {
              // The share sheet may include a title and address on separate lines.
              // Extract only the single validated link, never the surrounding text.
              const urls = event.clipboardData
                .getData("text/plain")
                .match(/https?:\/\/[^\s]+/gi);
              if (urls?.length === 1 && naverLink(urls[0])) {
                event.preventDefault();
                update({ naver_url: urls[0] });
              }
            }}
            onChange={(e) => update({ naver_url: e.target.value })}
          />
        </Field>
        {invalid && (
          <p role="alert" className="error">
            네이버지도에서 복사한 https 링크를 확인해 주세요.
          </p>
        )}
        {link && !located(data) && (
          <p className={css.hint}>
            {suggested
              ? "링크에 있는 좌표를 지도에서 확인해 주세요."
              : "링크를 함께 저장할게요. 지도에 표시하려면 직접 위치를 골라 주세요."}
          </p>
        )}
        {suggested && (
          <button
            className="link"
            disabled={!ready && picking}
            onClick={() => focus(suggested)}
          >
            링크 위치 확인하기
          </button>
        )}
        {picking ? (
          <section className={css.pick}>
            <div className={css.title}>
              <h3>핀 위치</h3>
              <div className={css.jumps}>
                {(moved || located(data)) && (
                  <button
                    onClick={() => {
                      pick(false);
                      move(false);
                    }}
                  >
                    {located(data) ? "변경 취소" : "핀 없이"}
                  </button>
                )}
                {Object.entries(cities).map(([name, center]) => (
                  <button
                    key={name}
                    disabled={!ready}
                    onClick={() => focus(center, 13)}
                  >
                    {name}
                  </button>
                ))}
              </div>
            </div>
            <div className={css.smallMap}>
              <PlaceMap
                {...map}
                places={[]}
                picking
                onView={(center, zoom) => {
                  change({ center, zoom });
                  if (
                    Math.abs(map.center.lat - center.lat) +
                      Math.abs(map.center.lng - center.lng) >
                    0.000001
                  )
                    move(true);
                }}
                onPick={() => move(true)}
                onReady={setReady}
                onSelect={() => {}}
              />
            </div>
            {ready && (
              <>
                <p className={css.hint}>
                  지도를 누르거나 움직여 가운데 핀을 맞춰 주세요.
                </p>
                {!moved && (
                  <button
                    className="secondary wide"
                    onClick={() => select(map.center)}
                  >
                    <Icon name="date" size={17} />이 위치로 선택
                  </button>
                )}
              </>
            )}
            <ManualPoint select={select} />
          </section>
        ) : (
          <div className={css.coords}>
            <span>
              <Icon name="date" size={18} />
              {located(data)
                ? data.lat.toFixed(5) + ", " + data.lng.toFixed(5)
                : "위치 미지정"}
            </span>
            <button
              className="link"
              onClick={() => {
                if (located(data))
                  change({
                    center: { lat: data.lat, lng: data.lng },
                    zoom: 17,
                  });
                pick(true);
              }}
            >
              {located(data) ? "위치 변경" : "핀 찍기"}
            </button>
            {located(data) && (
              <button
                aria-label="핀 제거"
                className="icon-btn"
                onClick={() => update({ lat: null, lng: null })}
              >
                <Icon name="close" size={18} />
              </button>
            )}
          </div>
        )}
        <div>
          <h3>카테고리</h3>
          <div className={css.options}>
            {placeCategories.map((category) => (
              <button
                aria-pressed={data.category === category}
                key={category}
                onClick={() => update({ category })}
              >
                {category}
              </button>
            ))}
          </div>
        </div>
        <Field label="주소 (선택)">
          <input
            value={data.address}
            maxLength={240}
            onChange={(e) => update({ address: e.target.value })}
          />
        </Field>
        <Field label="방문 상태">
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
            <option disabled={hasReviews}>가고 싶어요</option>
            <option>다녀왔어요</option>
            <option>또 가고 싶어요</option>
          </select>
        </Field>
        {data.visited_on !== null && (
          <Field label="방문일">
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
            후기가 남아 있으면 방문 기록을 지울 수 없어요.
          </p>
        )}
        <Field label="대표 메뉴 (선택)">
          <input
            value={data.menu}
            maxLength={120}
            onChange={(e) => update({ menu: e.target.value })}
          />
        </Field>
        <Field label="예상 가격대 (선택)">
          <input
            value={data.price}
            maxLength={60}
            placeholder="예) 1인 1~2만 원"
            onChange={(e) => update({ price: e.target.value })}
          />
        </Field>
        <Field label="메모 (선택)">
          <textarea
            value={data.memo}
            rows={3}
            maxLength={1000}
            onChange={(e) => update({ memo: e.target.value })}
            placeholder="함께 먹고 싶은 메뉴나 기억할 것"
          />
        </Field>
        <div className={css.save}>
          {warn && (
            <p className={css.duplicate} role="alert">
              비슷한 장소가 있어요. <strong>{warn.name}</strong> {warn.address}{" "}
              <button className="link" onClick={() => confirm(undefined)}>
                다시 확인
              </button>
            </p>
          )}
          <Notice text={action.error} />
          {moved ? (
            <button
              className="primary wide"
              disabled={!ready}
              onClick={() => select(map.center)}
            >
              <Icon name="date" size={17} />이 위치로 선택
            </button>
          ) : (
            <button
              className="primary wide"
              disabled={
                !data.name.trim() ||
                action.busy ||
                invalid ||
                (data.visited_on !== null &&
                  (!data.visited_on || data.visited_on > today))
              }
              onClick={submit}
            >
              {action.busy
                ? "저장 중…"
                : warn
                  ? "그래도 저장"
                  : original
                    ? "수정 완료"
                    : "저장하기"}
            </button>
          )}
        </div>
      </div>
    </Dialog>
  );
}
