"use client";

import { useLayoutEffect, useRef, useState } from "react";
import type { Home, Member, Place } from "../lib/model";
import { saveHome, removeHome } from "../lib/db";
import type { Viewport } from "../lib/places";
import { sameView, validPoint } from "../lib/mapGeometry";
import { changePreview, startPreview } from "../lib/importLocation";
import { useRoom } from "./room";
import { Dialog, Icon, Notice, useAction } from "./ui";
import { HomeIcon } from "./HomeIcon";
import {
  HomeImport,
  HomeResult,
  HomeSource,
  type HomePreview,
} from "./HomeImport";
import { PlaceMap } from "./PlaceMap";
import css from "./HomeSheet.module.css";

type Props = {
  view: Viewport;
  visible: boolean;
  setVisible: (value: boolean) => void;
  close: () => void;
  visit: (home: Home) => void;
  nearby: Place[];
  selectPlace: (place: Place) => void;
};

// Keep the revision from the instant editing began, even after another
// device refreshes the room. Never rebase an unsaved pin onto a new row.
type Draft = { member: Member; previous?: Home };

function HomePicker({
  draft: { member, previous },
  view,
  visit,
  cancel,
  source,
  search,
  methods,
  chooseAgain,
}: Pick<Props, "view" | "visit"> &
  HomePreview & { draft: Draft; cancel: () => void }) {
  const { uid, space, refresh, notify } = useRoom();
  const manual = source.kind === "manual";
  const [preview, setPreview] = useState(() => {
    if (source.kind === "reference") return startPreview(source.item);
    if (source.kind === "manual") {
      const initial = startPreview(previous ?? view.center);
      if (!previous) initial.view.zoom = view.zoom;
      return changePreview(initial, { type: "adjust" });
    }
    return { ...startPreview(source.point), point: source.point };
  });
  function dispatch(event: Parameters<typeof changePreview>[1]) {
    setPreview((p) => changePreview(p, event));
  }
  const { view: map, origin, point, before } = preview;
  const adjusting = !!before;
  const dragging = useRef(false);
  const [ready, setReady] = useState(false);
  const [settled, setSettled] = useState(false);
  const { run, busy, error } = useAction();
  const active = useRef(false);
  useLayoutEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
    };
  }, []);
  const pinView = { center: point ?? origin, zoom: map.zoom };
  const moved = !sameView(map, pinView);
  const available = ready && settled && !busy;
  const latest = space.homes?.find((h) => h.user_id === uid);
  const stale =
    !space.homes ||
    uid !== member.user_id ||
    space.couple.id !== member.couple_id ||
    latest?.revision !== previous?.revision;
  const canSave =
    !stale &&
    available &&
    !moved &&
    !!point &&
    validPoint(point) &&
    (!previous || !sameView(pinView, { center: previous, zoom: map.zoom }));
  function save() {
    if (!canSave || !point || (adjusting && !manual)) return;
    void run(async () => {
      const saved = await saveHome(member, point, previous).finally(refresh);
      if (!active.current) return;
      visit(saved);
      notify(previous ? "집 위치를 변경했어요." : "내 집을 등록했어요.");
    });
  }
  return (
    <Dialog
      title={adjusting ? "집 위치 조정" : "집 위치 확인"}
      onClose={() => !busy && cancel()}
    >
      <div className={css.picker} aria-busy={busy}>
        <div className={css.heading}>
          <strong>우리 집 위치가 맞는지 확인해 주세요.</strong>
          {source.kind === "reference" ? (
            <>
              <HomeResult item={source.item} />
              <HomeSource item={source.item} />
            </>
          ) : (
            source.kind !== "manual" && (
              <small>
                {source.kind === "gps" ? "현재 위치" : "공유 링크의 위치"}
              </small>
            )
          )}
        </div>
        <div className={css.map} inert={busy}>
          <PlaceMap
            {...map}
            places={[]}
            picking={adjusting || !point}
            homePicker
            locate={false}
            marker={adjusting ? undefined : point ? "home" : "search"}
            originalPoint={
              adjusting ? (manual ? previous : origin) : (point ?? origin)
            }
            onSelect={() => {}}
            onReady={setReady}
            onSettledChange={(value) => {
              if (value) dragging.current = false;
              setSettled(value);
            }}
            onDragStart={() => {
              dragging.current = adjusting;
            }}
            onPick={(point) => dispatch({ type: "tap", point })}
            onView={(center, zoom) =>
              dispatch({
                type: "view",
                view: { center, zoom },
                dragged: dragging.current,
              })
            }
          />
          {!adjusting && moved && ready && (
            <button
              className={css.recenter}
              disabled={!available}
              onClick={() =>
                dispatch({ type: "view", view: pinView, dragged: false })
              }
            >
              <Icon name="date" size={16} /> 선택 위치로 돌아가기
            </button>
          )}
        </div>
        <div className={css.guide}>
          <strong role="status">
            {adjusting
              ? "지도를 누르거나 움직여 가운데 집을 맞춰 주세요."
              : point
                ? "집 아이콘이 가리키는 곳으로 등록돼요."
                : "초록 핀은 참고용이에요. 지도에서 집이 있는 곳을 누르거나 위치를 조정해 주세요."}
          </strong>
          <p>
            <Icon name="lock" size={15} /> 등록한 위치는 우리 둘만 볼 수 있어요.
          </p>
          <Notice
            text={
              stale
                ? "다른 기기에서 변경했어요. 취소 후 다시 열어 주세요."
                : error
            }
          />
          {adjusting && !manual ? (
            <div className={css.actions}>
              <button
                className="secondary"
                disabled={!available}
                onClick={() => dispatch({ type: "cancel" })}
              >
                조정 취소
              </button>
              <button
                className="primary"
                disabled={!canSave}
                onClick={() => setPreview({ ...preview, before: undefined })}
              >
                이 위치로 선택
              </button>
            </div>
          ) : (
            <div className={css.actions}>
              <button className="primary" onClick={save} disabled={!canSave}>
                {busy
                  ? "저장 중…"
                  : previous
                    ? "이 위치로 변경"
                    : "이 위치를 내 집으로 등록"}
              </button>
            </div>
          )}
          <div className={css.options}>
            {!adjusting && (
              <button
                disabled={!available}
                onClick={() => dispatch({ type: "adjust" })}
              >
                위치 조정
              </button>
            )}
            {chooseAgain && (
              <button disabled={busy} onClick={chooseAgain}>
                다른 후보 선택
              </button>
            )}
            <button disabled={busy} onClick={search}>
              다른 주소 검색
            </button>
            {manual && (
              <button disabled={busy} onClick={methods}>
                등록 방법 선택
              </button>
            )}
          </div>
        </div>
      </div>
    </Dialog>
  );
}

export function HomeSheet({
  view,
  visible,
  setVisible,
  close,
  visit,
  nearby,
  selectPlace,
}: Props) {
  const { uid, space, refresh, notify } = useRoom();
  const [draft, edit] = useState<Draft>();
  const { run, busy, error } = useAction();
  function remove(home: Home) {
    if (
      busy ||
      !window.confirm(
        "내 집 등록을 해제할까요? 두 사람의 지도에서 내 집이 사라져요.",
      )
    )
      return;
    void run(async () => {
      await removeHome(home).finally(refresh);
      notify("내 집 등록을 해제했어요.");
      close();
    });
  }
  if (
    draft &&
    draft.member.user_id === uid &&
    draft.member.couple_id === space.couple.id
  )
    return (
      <HomeImport editing={!!draft.previous} cancel={() => edit(undefined)}>
        {(preview) => (
          <HomePicker
            {...preview}
            draft={draft}
            view={view}
            visit={visit}
            cancel={() => edit(undefined)}
          />
        )}
      </HomeImport>
    );
  return (
    <Dialog title="우리 집" onClose={() => !busy && close()}>
      {!space.homes ? (
        <p>두 사람의 집을 등록하려면 먼저 우리 집 기능 설정이 필요해요.</p>
      ) : (
        <div className={css.sheet} aria-busy={busy}>
          {space.members.map((member) => {
            const mine = member.user_id === uid;
            const home = space.homes?.find((h) => h.user_id === member.user_id);
            const label = member.nickname + "의 집";
            return (
              <section
                className={css.card}
                key={member.user_id}
                data-dog={member.slot === 1}
              >
                <button
                  className={css.row}
                  aria-label={
                    home ? label + "으로 이동" : mine ? "내 집 등록" : undefined
                  }
                  disabled={busy || (!mine && !home)}
                  onClick={() => (home ? visit(home) : edit({ member }))}
                >
                  <HomeIcon dog={member.slot === 1} />
                  <strong>{label}</strong>
                  {home ? (
                    <span>
                      지도에서 보기 <Icon name="right" size={14} />
                    </span>
                  ) : mine ? (
                    <span>
                      <Icon name="plus" size={15} /> 내 집 등록
                    </span>
                  ) : (
                    <small>아직 등록하지 않았어요</small>
                  )}
                </button>
                {mine && home && (
                  <div className={css.manage}>
                    <button
                      disabled={busy}
                      onClick={() => edit({ member, previous: home })}
                    >
                      위치 수정
                    </button>
                    <button disabled={busy} onClick={() => remove(home)}>
                      {busy ? "해제 중…" : "등록 해제"}
                    </button>
                  </div>
                )}
              </section>
            );
          })}
          <button
            role="switch"
            aria-checked={visible}
            className={css.toggle}
            disabled={busy}
            onClick={() => setVisible(!visible)}
          >
            지도에 집 표시
            <span aria-hidden="true" />
          </button>
          <Notice text={error} />
          {!!nearby.length && (
            <div className={css.nearby}>
              <h3>겹쳐 있는 장소</h3>
              {nearby.map((p) => (
                <button
                  key={p.id}
                  disabled={busy}
                  onClick={() => selectPlace(p)}
                >
                  <Icon name="date" size={16} /> {p.name}
                  <Icon name="right" size={15} />
                </button>
              ))}
            </div>
          )}
        </div>
      )}
    </Dialog>
  );
}
