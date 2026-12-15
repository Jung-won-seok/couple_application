"use client";

import { useState } from "react";
import type { Home, Member, Place } from "../lib/model";
import { saveHome, removeHome } from "../lib/db";
import type { Viewport } from "../lib/places";
import { sameView, validPoint } from "../lib/mapGeometry";
import { useRoom } from "./room";
import { Dialog, Icon, Notice, useAction } from "./ui";
import { HomeIcon } from "./HomeIcon";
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
}: Pick<Props, "view" | "visit"> & { draft: Draft; cancel: () => void }) {
  const { uid, space, refresh, notify } = useRoom();
  const [map, setMap] = useState<Viewport>(
    previous ? { center: previous, zoom: 17 } : view,
  );
  const [settled, setSettled] = useState(false);
  const [chosen, setChosen] = useState(false);
  const { run, busy, error } = useAction();
  const latest = space.homes?.find((h) => h.user_id === uid);
  const stale =
    uid !== member.user_id ||
    space.couple.id !== member.couple_id ||
    latest?.revision !== previous?.revision;
  const canSave =
    !stale &&
    !busy &&
    settled &&
    chosen &&
    validPoint(map.center) &&
    (!previous || !sameView(map, { center: previous, zoom: map.zoom }));
  function save() {
    if (!canSave) return;
    void run(async () => {
      const saved = await saveHome(member, map.center, previous).finally(
        refresh,
      );
      visit(saved);
      notify(previous ? "집 위치를 변경했어요." : "내 집을 등록했어요.");
    });
  }
  return (
    <Dialog
      title={previous ? "집 위치 수정" : "내 집 등록"}
      onClose={() => !busy && cancel()}
    >
      <div className={css.picker} aria-busy={busy}>
        <div className={css.map} inert={busy}>
          <PlaceMap
            {...map}
            places={[]}
            picking
            originalPoint={previous}
            onView={(center, zoom) => setMap({ center, zoom })}
            onSelect={() => {}}
            onPick={() => setChosen(true)}
            onDragStart={() => setChosen(true)}
            onLocation={() => setChosen(true)}
            onSettledChange={setSettled}
          />
        </div>
        <div className={css.guide}>
          <strong>지도를 누르거나 움직여 가운데 핀을 맞춰 주세요.</strong>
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
          <div className={css.actions}>
            <button className="secondary" onClick={cancel} disabled={busy}>
              취소
            </button>
            <button className="primary" onClick={save} disabled={!canSave}>
              {busy
                ? "저장 중…"
                : previous
                  ? "집 위치 변경"
                  : "이 위치를 내 집으로 등록"}
            </button>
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
  if (draft)
    return (
      <HomePicker
        draft={draft}
        view={view}
        visit={visit}
        cancel={() => edit(undefined)}
      />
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
