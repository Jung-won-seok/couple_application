"use client";

import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { pretty } from "../lib/calendar";
import { db, check } from "../lib/db";
import type { Place } from "../lib/model";
import { plansForPlace } from "../lib/placeLinks";
import { useRoom } from "./room";
import { Dialog, Field, Icon, Notice, useAction } from "./ui";
import css from "./PlaceDetail.module.css";

function DatePicker({ place, close }: { place: Place; close: () => void }) {
  const { space, refresh } = useRoom();
  const [query, setQuery] = useState("");
  const action = useAction();
  const picker = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const body = picker.current!;
    const dialog = body.closest("dialog")!;
    const viewport = window.visualViewport;
    if (!viewport) return;
    // iOS can pan the visual viewport without resizing the layout viewport.
    // Keep the search results and Done control above the software keyboard.
    const fit = () => {
      const inset = window.innerHeight - viewport.height;
      const keyboard = viewport.scale === 1 && inset > 96;
      body.toggleAttribute("data-keyboard", keyboard);
      dialog.style.bottom = keyboard
        ? Math.max(0, inset - viewport.offsetTop) + "px"
        : "";
      dialog.style.maxHeight = keyboard ? viewport.height + "px" : "";
      body.style.setProperty("--visible-height", viewport.height + "px");
    };
    fit();
    viewport.addEventListener("resize", fit);
    viewport.addEventListener("scroll", fit);
    return () => {
      viewport.removeEventListener("resize", fit);
      viewport.removeEventListener("scroll", fit);
    };
  }, []);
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
    void action.run(async () => {
      const table = db().from("place_plan_links");
      // Remove only records the user saw. Never overwrite new links or stops
      // that the other member may have added while this picker was open.
      const result =
        planId && !id
          ? await table.insert({
              couple_id: place.couple_id,
              place_id: place.id,
              plan_id: planId,
            })
          : await table
              .delete()
              .in("id", id ? [id] : links.map((l) => l.id))
              .select("id");
      await refresh();
      const deleted = check(result);
      if (deleted && deleted.length !== (id ? 1 : links.length))
        throw new Error("다른 기기에서 연결이 변경됐어요. 다시 확인해 주세요.");
    });
  }

  return (
    <Dialog title="데이트 연결" onClose={() => !action.busy && close()}>
      <div className={css.picker} ref={picker}>
        <Field label="데이트 이름 검색">
          <input
            type="search"
            enterKeyHint="done"
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.nativeEvent.isComposing)
                e.currentTarget.blur();
            }}
            placeholder="데이트 이름을 입력해 주세요"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
        </Field>
        <small>
          여러 데이트에 사진을 연결할 수 있어요. 선택하면 바로 저장되고 기존
          동선은 유지돼요.
        </small>
        <div className={css.options}>
          {!search && (
            <button
              aria-pressed={!links.length}
              disabled={action.busy || !links.length}
              onClick={() => toggle(null)}
            >
              <span>연결하지 않음</span>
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
                <small>{pretty(p.start_day!, true)}</small>
                <strong>{p.title}</strong>
              </span>
              <span>{byPlan.has(p.id) && <Icon name="check" size={16} />}</span>
            </button>
          ))}
          {!shown.length && (
            <p>
              {search
                ? "검색한 데이트가 없어요."
                : "계획에서 날짜가 있는 데이트를 등록해 주세요."}
            </p>
          )}
        </div>
        <Notice text={action.error} />
        <button className="primary" disabled={action.busy} onClick={close}>
          {action.busy ? "저장 중…" : "완료"}
        </button>
      </div>
    </Dialog>
  );
}

export function PlaceConnections({ place }: { place: Place }) {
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
          <h3>연결된 데이트</h3>
          <button
            className={css.select}
            aria-haspopup="dialog"
            aria-expanded={choose}
            onClick={() => setChoose(true)}
          >
            <Icon name="calendar" size={18} />
            {plans.length ? "연결 변경" : "데이트를 선택해 주세요"}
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
              {pretty(p.start_day!, true)}
              {!linked.has(p.id) && " · 동선에 포함"}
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
