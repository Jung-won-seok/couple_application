"use client";
import { MediaTile } from "./MediaTile";
import { useState, type FormEvent } from "react";
import {
  categories,
  kindName,
  webUrl,
  type Category,
  type Kind,
  type Stop,
} from "../lib/model";
import { check, db } from "../lib/db";
import { pretty } from "../lib/calendar";
import { useRoom, type Panel } from "./room";
import styles from "./Everyday.module.css";
import {
  Dialog,
  Empty,
  Field,
  Icon,
  Notice,
  Section,
  useAction,
} from "./ui";
const blankStop = (): Stop => ({
  name: "",
  day: "",
  time: "",
  url: "",
  memo: "",
});
export function PlanEditor({
  panel,
}: {
  panel: Extract<Panel, { type: "edit" }>;
}) {
  const { space, open, refresh, today, notify } = useRoom(),
    p = panel.plan,
    a = useAction();
  const [kind, setKind] = useState<Kind>(p?.kind ?? panel.kind ?? "date"),
    [bucket, setBucket] = useState(Boolean(panel.bucket));
  const [from, setFrom] = useState(p?.start_day || panel.day || today),
    [to, setTo] = useState(p?.end_day || panel.day || today),
    [annual, setAnnual] = useState(p?.annual ?? false);
  const [stops, setStops] = useState<Stop[]>(p?.stops ?? []),
    [category, setCategory] = useState<Category>(p?.category ?? panel.category ?? "체험");
  const [removingStop, setRemovingStop] = useState<number | null>(null);
  const [dirty, setDirty] = useState(false);
  function deleteStop(i: number) {
    setDirty(true);
    setStops((prev) => prev.filter((_, index) => index !== i));
    setRemovingStop(null);
  }
  function setStop(i: number, key: keyof Stop, value: string) {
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
        throw new Error("마지막 날은 시작일과 같거나 그 뒤여야 해요.");
      const itinerary =
        kind === "date"
          ? stops.map((s) => ({
              ...s,
              name: s.name.trim(),
              url: s.url.trim(),
              day: noDay ? "" : s.day,
            }))
          : [];
      for (const s of itinerary) {
        if (!s.name) throw new Error("방문할 장소 이름을 입력해 주세요.");
        if (s.url && !webUrl(s.url))
          throw new Error("지도 링크는 http 또는 https 주소로 입력해 주세요.");
        if (s.day && (s.day < from || s.day > end))
          throw new Error("방문일은 데이트 기간 안에서 선택해 주세요.");
      }
      const values = {
        title: String(f.get("title")).trim(),
        category,
        start_day: noDay ? null : from,
        end_day: noDay ? null : end,
        annual: repeats,
        stops: itinerary,
        memo: String(f.get("memo") || "").trim(),
      };
      if (!values.title) throw new Error("제목을 입력해 주세요.");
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
            .insert({ ...values, kind, couple_id: space.couple.id })
            .select("id")
            .single();
      const saved = check(result);
      if (!saved)
        throw new Error(
          "상대가 먼저 수정했어요. 창을 닫고 최신 일정을 다시 열어 주세요.",
        );
      await refresh();
      notify(noDay ? "버킷리스트에 담았어요." : "캘린더에 저장했어요.");
      open({ type: "detail", id: saved.id });
    });
  }
  return (
    <Dialog
      dirty={dirty}
      title={
        p && !p.start_day && !bucket
          ? "데이트로 잡기"
          : p
            ? "기록 수정"
            : bucket
              ? "버킷리스트에 담기"
              : "일정 추가"
      }
      onClose={() => {
        if (!a.busy) open(p ? { type: "detail", id: p.id } : null);
      }}
    >
      <form className="stack" onSubmit={save} onChange={() => setDirty(true)}>
        {!p && !panel.bucket && (
          <Field label="일정 종류">
            <select
              value={kind}
              onChange={(e) => {
                setKind(e.target.value as Kind);
                setBucket(false);
              }}
            >
              {Object.entries(kindName).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </select>
          </Field>
        )}
        {kind === "personal" && (
          <p className="info">
            두 사람이 함께 보는 개인 일정이에요. 서로 수정하거나 삭제할 수 있어요.
          </p>
        )}
        <Field label="제목">
          <input
            name="title"
            maxLength={100}
            required
            defaultValue={p?.title}
            placeholder={
              bucket ? "둘이 가고 싶은 곳이나 하고 싶은 일" : "어떤 날인가요?"
            }
          />
        </Field>
        {kind === "date" && (
          <Field label="분류">
            <select
              value={category}
              onChange={(e) => setCategory(e.target.value as Category)}
            >
              {categories.map((c) => (
                <option key={c}>{c}</option>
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
            날짜는 나중에 정하고 버킷리스트에 담기
          </label>
        )}
        {!bucket && (
          <>
            <div className="form-grid">
              <Field label="시작일">
                <input
                  required
                  type="date"
                  value={from}
                  onChange={(e) => {
                    const next = e.target.value;
                    if (from && next && from === to && kind === "date") {
                      setStops((prev) =>
                        prev.map((s) => s.day === from ? { ...s, day: next } : s),
                      );
                    }
                    setFrom(next);
                    if (to === from || to < next) setTo(next);
                  }}
                />
              </Field>
              {!(kind === "anniversary" && annual) && (
                <Field label="마지막 날">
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
                매년 반복
              </label>
            )}
          </>
        )}
        {kind === "date" && (
          <div className="stack">
            <div className="section-head">
              <h3>방문 순서 <small>(선택)</small></h3>
              <button
                type="button"
                className="link"
                onClick={() => setStops([...stops, blankStop()])}
              >
                <Icon name="plus" size={16} /> 장소 추가
              </button>
            </div>
            {stops.map((s, i) => (
              <fieldset key={i} className="stop-edit">
                <legend>{i + 1}번째 장소</legend>
                <Field label="장소 이름">
                  <input
                    required
                    maxLength={100}
                    value={s.name}
                    onChange={(e) => setStop(i, "name", e.target.value)}
                  />
                </Field>
                <div className="form-grid">
                  {!bucket && (
                    <Field label="방문일">
                      <input
                        type="date"
                        min={from}
                        max={to}
                        value={s.day}
                        onChange={(e) => setStop(i, "day", e.target.value)}
                      />
                    </Field>
                  )}
                  <Field label="시간">
                    <input
                      type="time"
                      value={s.time}
                      onChange={(e) => setStop(i, "time", e.target.value)}
                    />
                  </Field>
                </div>
                <Field label="지도 링크">
                  <input
                    type="url"
                    autoCapitalize="none"
                    autoCorrect="off"
                    placeholder="https://"
                    value={s.url}
                    onChange={(e) => setStop(i, "url", e.target.value)}
                  />
                </Field>
                <Field label="장소 메모">
                  <input
                    value={s.memo}
                    maxLength={300}
                    onChange={(e) => setStop(i, "memo", e.target.value)}
                  />
                </Field>
                <div className={"mini-actions " + styles.stopActions}>
                  <button
                    type="button"
                    aria-label={`${i + 1}번째 장소 위로`}
                    disabled={!i}
                    onClick={() => move(i, -1)}
                  >
                    위로
                  </button>
                  <button
                    type="button"
                    aria-label={`${i + 1}번째 장소 아래로`}
                    disabled={i === stops.length - 1}
                    onClick={() => move(i, 1)}
                  >
                    아래로
                  </button>
                  <button
                    type="button"
                    aria-label={`${i + 1}번째 장소 삭제`}
                    aria-expanded={removingStop === i}
                    className="danger"
                    onClick={() => {
                      if (!Object.values(s).some(Boolean)) deleteStop(i);
                      else setRemovingStop(removingStop === i ? null : i);
                    }}
                  >
                    장소 삭제
                  </button>
                </div>
                {removingStop === i && (
                  <div className="confirm">
                    <p>{i + 1}번째 장소를 동선에서 뺄까요?</p>
                    <div className={styles.confirmActions}>
                      <button type="button" className="secondary" onClick={() => setRemovingStop(null)}>
                        취소
                      </button>
                      <button type="button" className="secondary danger" onClick={() => deleteStop(i)}>
                        장소 빼기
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
                onClick={() => setStops([...stops, blankStop()])}
              >
                <Icon name="plus" size={16} /> 다음 장소 추가
              </button>
            )}
          </div>
        )}
        <Field label="메모">
          <textarea
            rows={2}
            name="memo"
            maxLength={2000}
            defaultValue={p?.memo}
          />
        </Field>
        <Notice text={a.error} />
        <button className="primary sticky-action" disabled={a.busy}>
          {a.busy ? "저장 중…" : bucket ? "버킷리스트에 저장" : "일정 저장"}
        </button>
      </form>
    </Dialog>
  );
}
export function PlanDetail({ id }: { id: string }) {
  const { space, uid, open: showPanel, refresh, notify, today } = useRoom();
  const a = useAction(),
    [remove, setRemove] = useState(false),
    [draft, setDraft] = useState<string | undefined>();
  const p = space.plans.find((x) => x.id === id);
  if (!p)
    return (
      <Dialog title="일정" onClose={() => showPanel(null)}>
        <p>이 일정은 삭제됐어요.</p>
      </Dialog>
    );
  const plan = p;
  const media = space.media.filter((x) => x.plan_id === id),
    moments = space.moments.filter((x) => x.plan_id === id),
    mine = moments.find((x) => x.author_id === uid);
  const dirty = draft !== undefined && draft !== (mine?.body ?? "");
  function open(next: Panel | null) {
    if (a.busy) return;
    if (!next || !dirty || window.confirm("작성 중인 소감을 저장하지 않고 이동할까요?"))
      showPanel(next);
  }
  function saveMoment(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const body = String(new FormData(e.currentTarget).get("body") || "").trim();
    void a.run(async () => {
      if (!body) throw new Error("기억에 남은 순간을 입력해 주세요.");
      if (mine)
        check(
          await db()
            .from("moments")
            .update({ body })
            .eq("id", mine.id)
            .select("id")
            .single(),
        );
      else
        check(
          await db()
            .from("moments")
            .insert({ couple_id: space.couple.id, plan_id: id, body }),
        );
      await refresh();
      setDraft(undefined);
      notify("한 줄 소감을 남겼어요.");
    });
  }
  return (
    <Dialog
      title={p.title}
      dirty={dirty}
      onClose={() => {
        if (!a.busy) open(null);
      }}
    >
      <div className="stack">
        <div className="detail-tags">
          <span className={"kind " + p.kind}>{kindName[p.kind]}</span>
          {p.kind === "date" && <span className="mini-pill">{p.category}</span>}
          <small>{space.members.find((m) => m.user_id === p.author_id)?.nickname} 작성</small>
        </div>
        <p className="detail-date">
          {p.start_day
            ? pretty(p.start_day, true) +
              (p.end_day !== p.start_day
                ? " – " + pretty(p.end_day!, true)
                : "")
            : "아직 날짜를 정하지 않았어요."}
          {p.annual ? " · 매년 반복" : ""}
        </p>
        {p.memo && <p className="preserve">{p.memo}</p>}
        {p.stops.length > 0 && (
          <ol className="route">
            {p.stops.map((s, i) => (
              <li key={i}>
                <b>{i + 1}</b>
                <div>
                  <strong>{s.name}</strong>
                  <small>
                    {[s.day ? pretty(s.day) : "", s.time]
                      .filter(Boolean)
                      .join(" · ")}
                  </small>
                  {s.memo && <p>{s.memo}</p>}
                  {s.url && webUrl(s.url) && (
                    <a href={webUrl(s.url)!} target="_blank" rel="noreferrer">
                      지도 열기 ↗
                    </a>
                  )}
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
              데이트로 잡기
            </button>
          )}
          <button
            className="secondary"
            onClick={() =>
              open({ type: "edit", plan: p, bucket: !p.start_day })
            }
          >
            수정
          </button>
          <button className="link danger" onClick={() => setRemove(!remove)}>
            삭제
          </button>
        </div>
        {remove && (
          <div className="confirm">
            <p>
              {p.start_day ? "이 일정" : "이 버킷리스트 항목"}을 두 사람의 목록에서 삭제할까요?
              {moments.length > 0 && ` 한 줄 소감 ${moments.length}개도 삭제돼요.`}
              {media.length > 0 && " 사진과 영상은 앨범에 남아요."}
            </p>
            <div className={styles.confirmActions}>
              <button className="secondary" disabled={a.busy} onClick={() => setRemove(false)}>
                취소
              </button>
              <button
                className="secondary danger"
                disabled={a.busy}
                onClick={() =>
                  void a.run(async () => {
                    check(
                      await db()
                        .from("plans")
                        .delete()
                        .eq("id", id)
                        .eq("revision", p.revision)
                        .select("id")
                        .single(),
                    );
                    await refresh();
                    showPanel(null);
                    notify("일정을 삭제했어요.");
                  })
                }
              >
                {a.busy ? "삭제 중…" : p.start_day ? "일정 삭제" : "항목 삭제"}
              </button>
            </div>
          </div>
        )}
        {p.kind === "date" && p.start_day && (
          <>
            <Section
              title="데이트 앨범"
              action={
                <button
                  className="link"
                  onClick={() => open({ type: "upload", plan })}
                >
                  <Icon name="plus" size={16} /> 사진·영상 추가
                </button>
              }
            >
              {!space.mediaLoaded ? <p role="status">데이트 앨범을 불러오는 중…</p> : media.length ? (
                <div className="recent-grid">
                  {media.map((m) => (
                    <div key={m.id} className="recent-item">
                      <MediaTile item={m} open={()=>open({type:"media",media:m,ids:media.map(x=>x.id),returnPlanId:p.id})}/>
                      <button
                        className="link"
                        onClick={() => open({ type: "media", media: m, ids:media.map(x=>x.id),returnPlanId:p.id })}
                      >
                        사진·영상 상세
                      </button>
                    </div>
                  ))}
                </div>
              ) : (
                <Empty
                  icon="camera"
                  title="이 데이트의 첫 사진을 남겨요"
                  action={
                    <button
                      className="link"
                      onClick={() => open({ type: "upload", plan })}
                    >
                      사진·영상 올리기
                    </button>
                  }
                />
              )}
            </Section>
            <Section title="우리의 한 줄 소감">
              {moments.map((m) => (
                <div key={m.id} className="moment-row">
                  <small>
                    {space.members.find((x) => x.user_id === m.author_id)
                      ?.nickname || "우리"}
                  </small>
                  <span>{m.body}</span>
                </div>
              ))}
              <form className="stack" onSubmit={saveMoment}>
                <Field label="나의 한 줄">
                  <textarea
                    key={mine?.id ?? "new"}
                    required
                    name="body"
                    maxLength={240}
                    disabled={a.busy}
                    value={draft ?? mine?.body ?? ""}
                    onChange={(e) => setDraft(e.target.value)}
                    placeholder="어떤 순간이 가장 기억에 남았나요?"
                    rows={2}
                  />
                </Field>
                <button className="secondary" disabled={a.busy || !dirty}>
                  {a.busy ? "처리 중…" : mine ? "내 소감 수정" : "내 소감 남기기"}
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
