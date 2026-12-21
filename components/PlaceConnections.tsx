"use client";

import { useLocale } from "./Language";
import { placeText } from "../lib/placeMessages";
import { useMemo, useState } from "react";
import { pretty } from "../lib/calendar";
import { db, check } from "../lib/db";
import type { Place } from "../lib/model";
import { plansForPlace } from "../lib/placeLinks";
import { useRoom } from "./room";
import { Dialog, Field, Icon, Notice, useAction } from "./ui";
import css from "./PlaceDetail.module.css";

function DatePicker({ place, close }: { place: Place; close: () => void }) {
  const { lang, t } = useLocale();
  const tr = placeText(lang);
  const { space, refresh } = useRoom();
  const [undo, setUndo] = useState<
    { added: string; plan: string } | { removed: string[] }
  >();
  const [query, setQuery] = useState("");
  const action = useAction();
  const links = space.placePlanLinks.filter((l) => l.place_id === place.id);
  const byPlan = new Map(links.map((l) => [l.plan_id, l.id]));
  const dates = useMemo(
    () =>
      space.plans
        .filter((p) => p.kind === "date" && p.start_day)
        .sort(
          (a, b) =>
            b.start_day!.localeCompare(a.start_day!) ||
            b.created_at.localeCompare(a.created_at),
        ),
    [space.plans],
  );
  const search = query.trim().toLocaleLowerCase();
  const shown = dates.filter((p) =>
    p.title.toLocaleLowerCase().includes(search),
  );

  function toggle(planId: string | null) {
    const id = planId && byPlan.get(planId);
    setUndo(undefined);
    const removed = links.filter((link) => !planId || link.id === id);
    void action.run(async () => {
      const table = db().from("place_plan_links");
      // Remove only records the user saw. Never overwrite new links or stops
      // that the other member may have added while this picker was open.
      const result =
        planId && !id
          ? await table
              .insert({
                couple_id: place.couple_id,
                place_id: place.id,
                plan_id: planId,
              })
              .select("id")
          : await table
              .delete()
              .in("id", id ? [id] : links.map((l) => l.id))
              .select("id");
      await refresh();
      const changed = check(result);
      if (!changed || changed.length !== (planId ? 1 : links.length))
        throw new Error("다른 기기에서 연결이 변경됐어요. 다시 확인해 주세요.");
      if (planId && !id) setUndo({ added: changed[0].id, plan: planId });
      else setUndo({ removed: removed.map((l) => l.plan_id) });
    });
  }

  function restore() {
    if (!undo) return;
    void action.run(async () => {
      const table = db().from("place_plan_links");
      if ("added" in undo)
        check(await table.delete().eq("id", undo.added).select("id").single());
      else {
        const missing = undo.removed.filter((id) => !byPlan.has(id));
        if (missing.length)
          check(
            await table.insert(
              missing.map((plan_id) => ({
                plan_id,
                place_id: place.id,
                couple_id: place.couple_id,
              })),
            ),
          );
      }
      setUndo(undefined);
      await refresh();
    });
  }

  return (
    <Dialog
      title={t("사진·영상 연결", "Связать фото и видео")}
      onClose={() => !action.busy && close()}
    >
      <div className={css.picker}>
        <Field label={tr("데이트 이름 검색")}>
          <input
            type="search"
            enterKeyHint="done"
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.nativeEvent.isComposing)
                e.currentTarget.blur();
            }}
            placeholder={tr("데이트 이름을 입력해 주세요")}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
        </Field>
        <small>
          {t("사진과 영상을 여러 데이트에 연결할 수 있어요. 선택하면 바로 저장되고 기존 동선은 유지돼요.",
            "Фото и видео можно привязать к нескольким свиданиям. Выбор сохраняется сразу. Маршруты останутся прежними.")}
        </small>
        <div className={css.options}>
          {!search && (
            <button
              aria-pressed={!links.length}
              disabled={action.busy || !links.length}
              onClick={() => toggle(null)}
            >
              <span>{tr("연결하지 않음")}</span>
              <span>{!links.length && <Icon name="check" size={16} />}</span>
            </button>
          )}
          {shown.map((p) => (
            <button
              key={p.id}
              aria-pressed={byPlan.has(p.id)}
              disabled={action.busy}
              onClick={() => toggle(p.id)}
            >
              <span>
                <small>{pretty(p.start_day!, true, lang)}</small>
                <strong>{p.title}</strong>
              </span>
              <span>{byPlan.has(p.id) && <Icon name="check" size={16} />}</span>
            </button>
          ))}
          {!shown.length && (
            <p>
              {search
                ? tr("검색한 데이트가 없어요.")
                : tr("계획에서 날짜가 있는 데이트를 등록해 주세요.")}
            </p>
          )}
        </div>
        {undo &&
          (!("added" in undo) || byPlan.get(undo.plan) === undo.added) && (
            <button className="link" disabled={action.busy} onClick={restore}>
              {t("방금 변경 취소", "Отменить последнее изменение")}
            </button>
          )}
        <Notice text={action.error} />
        <button className="primary" disabled={action.busy} onClick={close}>
          {action.busy ? tr("저장 중…") : tr("완료")}
        </button>
      </div>
    </Dialog>
  );
}

export function PlaceConnections({ place }: { place: Place }) {
  const { lang, t } = useLocale();
  const tr = placeText(lang);
  const { space, open } = useRoom();
  const [choose, setChoose] = useState(false);
  const plans = plansForPlace(space, place.id);
  const linked = new Set(plans.map((p) => p.id));
  const stops = space.plans.filter(
    (p) =>
      p.kind === "date" &&
      p.start_day &&
      !linked.has(p.id) &&
      p.stops.some((s) => s.place_id === place.id),
  );
  const enabled = space.couple.links_revision != null;
  if (!enabled && !stops.length) return null;
  return (
    <section className={css.connections}>
      {enabled && (
        <>
          <h3>{tr("연결된 데이트")}</h3>
          <button
            className={css.select}
            aria-haspopup="dialog"
            aria-expanded={choose}
            onClick={() => setChoose(true)}
          >
            <Icon name="calendar" size={18} />
            {t("사진·영상 연결", "Связать фото и видео")}
            <Icon name="right" size={16} />
          </button>
        </>
      )}
      {[...plans, ...stops].map((p) => (
        <button
          key={p.id}
          className={css.date}
          onClick={() => open({ type: "detail", id: p.id })}
        >
          <span>
            <small>
              {pretty(p.start_day!, true, lang)}
              {!linked.has(p.id) && " " + tr("· 동선에 포함")}
            </small>
            <strong>{p.title}</strong>
          </span>
          <Icon name="right" size={16} />
        </button>
      ))}
      {choose && <DatePicker place={place} close={() => setChoose(false)} />}
    </section>
  );
}
