"use client";
import { useState } from "react";
import { agenda, type Occurrence } from "../lib/agenda";
import {
  countdown,
  distance,
  monthDays,
  monthStart,
  plusDays,
  pretty,
} from "../lib/calendar";
import { categories, kindName, type Category, type Plan, type Kind } from "../lib/model";
import { MediaTile } from "./MediaTile";
import { Empty, Icon, Section, SignedMedia } from "./ui";
import { WelcomeScene } from "./WelcomeScene";
import type { useWelcome } from "./useWelcome";
import { useRoom } from "./room";
import styles from "./Everyday.module.css";
import dynamic from "next/dynamic";
import { PlaceEntry } from "./PlaceEntry";

const Places = dynamic(() => import("./Places").then((m) => m.Places), {
  loading: () => <p role="status">맛집 지도를 열고 있어요…</p>,
});

export function PageHead({
  title,
  children,
}: {
  title: string;
  children?: React.ReactNode;
}) {
  return (
    <div className="page-head">
      <h1>{title}</h1>
      {children}
    </div>
  );
}
const kindMark = { date: "♥", personal: "●", anniversary: "✦" };
function KindTag({ kind }: { kind: Kind }) {
  return (
    <span className={"kind " + kind}>
      <span aria-hidden="true">{kindMark[kind]}</span>
      {kindName[kind]}
    </span>
  );
}
export function Home({ welcome }: { welcome: ReturnType<typeof useWelcome> }) {
  const { space, today, open, go } = useRoom();
  const days = distance(space.couple.start_day, today) + 1;
  const upcoming = space.plans
    .filter((p) => p.kind === "date" && p.start_day && p.end_day! >= today)
    .sort((a, b) => a.start_day!.localeCompare(b.start_day!))[0];
  const anniversary = agenda(
    space.plans,
    space.couple.start_day,
    today,
    plusDays(today, 370),
    space.members,
  ).filter((x) => x.kind === "anniversary")[0];
  const recent = space.media.slice(0, 4);
  const past = space.plans
    .filter(p => p.kind === "date" && p.end_day && p.end_day < today)
    .sort((a, b) => b.end_day!.localeCompare(a.end_day!))
    .slice(0, 3);
  const latestMoments = space.moments
    .map((m) => ({ m, p: space.plans.find((p) => p.id === m.plan_id) }))
    .filter((x) => x.p)
    .sort((a, b) => (b.p!.start_day || "").localeCompare(a.p!.start_day || ""))
    .slice(0, 2);
  return (
    <>
      <section className="postcard" aria-label="우리의 오늘">
        <WelcomeScene {...welcome} />
        <div className="together-since">
          {space.couple.cover_path && (
            <SignedMedia className="couple-photo" path={space.couple.cover_path}
              mime="image/jpeg" alt="우리의 커플 사진" />
          )}
          <div>
            <strong>함께한 지 <b>{days.toLocaleString("ko-KR")}</b>일째</strong>
            <small>{pretty(space.couple.start_day, true)}부터</small>
          </div>
          <time dateTime={today}>{pretty(today)}</time>
        </div>
      </section>
      <div className="summary-grid">
        <Section title="다음 데이트">
          {upcoming ? (
            <button
              className="summary"
              onClick={() => open({ type: "detail", id: upcoming.id })}
            >
              <span className="mini-pill">
                {upcoming.start_day! < today
                  ? "진행 중"
                  : countdown(upcoming.start_day!, today)}
              </span>
              <strong>{upcoming.title}</strong>
              <small>{pretty(upcoming.start_day!)}</small>
            </button>
          ) : (
            <button
              className="summary"
              onClick={() => open({ type: "edit", kind: "date", day: today })}
            >
              <span className="sum-icon">
                <Icon name="date" />
              </span>
              <strong>데이트 등록하기</strong>
              <small>
                만날 날을 정해 봐요 <Icon name="arrow" size={14} />
              </small>
            </button>
          )}
        </Section>
        <Section title="다가오는 기념일">
          <button
            className="summary lilac"
            onClick={() =>
              anniversary?.plan
                ? open({ type: "detail", id: anniversary.plan.id })
                : go("calendar", anniversary?.day)
            }
          >
            <span className="mini-pill">
              {anniversary ? countdown(anniversary.day, today) : "기념일"}
            </span>
            <strong>{anniversary?.title ?? "기념일 보기"}</strong>
            <small>
              {anniversary ? pretty(anniversary.day) : "우리 캘린더"}
            </small>
          </button>
        </Section>
      </div>
      <Section
        title="최근 추억"
        action={
          <button className="link" onClick={() => go("album")}>
            앨범 보기 <Icon name="right" size={14} />
          </button>
        }
      >
        {recent.length > 0 ? (
          <div className="recent-grid">
            {recent.map((m) => (
              <div className="recent-item" key={m.id}>
                <MediaTile item={m} open={() => open({type:"media",media:m,ids:recent.map(x=>x.id)})}/>
                <button
                  className="link"
                  onClick={() => open({ type: "media", media: m, ids:recent.map(x=>x.id) })}
                >
                  {m.caption || pretty(m.day)}
                </button>
              </div>
            ))}
          </div>
        ) : (
          <Empty
            icon="album"
            title="첫 추억을 남겨 볼까요?"
            action={
              <button
                className="secondary"
                onClick={() => open({ type: "upload" })}
              >
                <Icon name="plus" size={16} /> 사진·영상 올리기
              </button>
            }
          />
        )}
        {latestMoments.map(({ m, p }) => (
          <button
            key={m.id}
            className="moment-row"
            onClick={() => open({ type: "detail", id: p!.id })}
          >
            <small>
              {p!.title} ·{" "}
              {space.members.find((x) => x.user_id === m.author_id)?.nickname}
            </small>
            <span>{m.body}</span>
          </button>
        ))}
      </Section>
      {past.length > 0 && (
        <Section title="최근 데이트">
          <div className="card list">
            {past.map(plan => (
              <button key={plan.id} className="list-row"
                onClick={() => open({type:"detail", id:plan.id})}>
                <small>{pretty(plan.start_day!)}</small>
                <strong>{plan.title}</strong><Icon name="right" size={16} />
              </button>
            ))}
          </div>
        </Section>
      )}
    </>
  );
}
export function Calendar({ initialDay }: { initialDay?: string }) {
  const { space, today, open } = useRoom();
  const [selected, setSelected] = useState(initialDay ?? today),
    [month, setMonth] = useState(monthStart(initialDay ?? today)),
    [filter, setFilter] = useState<Kind | null>(null);
  const days = monthDays(month);
  const all = agenda(
    space.plans,
    space.couple.start_day,
    days[0],
    days[days.length - 1],
    space.members,
  );
  const visible = filter ? all.filter((a) => a.kind === filter) : all;
  const unfiltered = all.filter(
    (a) => a.day <= selected && a.end >= selected,
  );
  const selectedEvents = unfiltered.filter((a) => !filter || a.kind === filter);
  const hidden = unfiltered.length - selectedEvents.length;
  function addEvent() {
    open({ type: "edit", kind: filter ?? "date", day: selected });
  }
  function move(n: number) {
    const first = monthStart(month, n);
    setMonth(first);
    setSelected(today.startsWith(first.slice(0, 7)) ? today : first);
  }
  function clickDay(day: string) {
    setSelected(day);
    setMonth(monthStart(day));
  }
  function eventRow(e: Occurrence) {
    const author = e.kind === "personal"
      ? space.members.find((m) => m.user_id === e.plan?.author_id)
      : undefined;
    const content = (
      <>
        <KindTag kind={e.kind} />
        <strong>
          {e.title}
          {author && <small className={styles.author}>{author.nickname}</small>}
        </strong>
        {e.plan ? <Icon name="right" size={16} /> : <small>자동 기념일</small>}
      </>
    );
    return e.plan ? (
      <button
        className="list-row"
        key={e.id}
        onClick={() => open({ type: "detail", id: e.id })}
      >
        {content}
      </button>
    ) : (
      <div key={e.id} className="list-row">
        {content}
      </div>
    );
  }
  return (
    <>
      <PageHead title="커플 캘린더">
        <button className="primary" onClick={addEvent}>
          <Icon name="plus" size={16} /> 일정 추가
        </button>
      </PageHead>
      <section className="calendar-card card">
        <div className="month-bar">
          <h2>
            {Number(month.slice(0, 4))}년 {Number(month.slice(5, 7))}월
          </h2>
          <div>
            <button className="link" onClick={() => clickDay(today)}>
              오늘
            </button>
            <button
              className="icon-btn"
              aria-label="이전 달"
              onClick={() => move(-1)}
            >
              <Icon name="left" />
            </button>
            <button
              className="icon-btn"
              aria-label="다음 달"
              onClick={() => move(1)}
            >
              <Icon name="right" />
            </button>
          </div>
        </div>
        <div className="calendar-grid">
          {["일", "월", "화", "수", "목", "금", "토"].map((w) => (
            <span className="weekday" key={w}>
              {w}
            </span>
          ))}
          {days.map((day) => {
            const items = visible.filter((x) => x.day <= day && x.end >= day);
            const kinds = Array.from(new Set(items.map((x) => x.kind)));
            return (
              <button
                className={
                  "cell " +
                  (selected === day ? "selected " : "") +
                  (day.slice(0, 7) !== month.slice(0, 7) ? "faded " : "") +
                  (day === today ? "is-today" : "")
                }
                key={day}
                onClick={() => clickDay(day)}
                aria-current={day === today ? "date" : undefined}
                aria-pressed={selected === day}
                aria-label={
                  pretty(day) +
                  ", " +
                  (items.map((i) => i.title).join(", ") || "일정 없음")
                }
              >
                <b>{Number(day.slice(8))}</b>
                <span className="cell-marks">
                  {kinds.map((k) => (
                    <i key={k} className={"dot " + k} aria-hidden="true">
                      {kindMark[k]}
                    </i>
                  ))}
                </span>
              </button>
            );
          })}
        </div>
      </section>
      <div className={"chips " + styles.calendarFilters} role="group" aria-label="일정 종류로 보기">
        <button aria-pressed={filter === null} onClick={() => setFilter(null)}>
          전체
        </button>
        {(["date", "personal", "anniversary"] as Kind[]).map((k) => (
          <button
            key={k}
            aria-pressed={filter === k}
            onClick={() => setFilter(filter === k ? null : k)}
          >
            <KindTag kind={k} />
          </button>
        ))}
      </div>
      <Section title={pretty(selected)}>
        {hidden > 0 && (
          <button className="link" onClick={() => setFilter(null)}>
            다른 일정 {hidden}개도 보기 <Icon name="right" size={15} />
          </button>
        )}
        {selectedEvents.length ? (
          <div className="card list">{selectedEvents.map(eventRow)}</div>
        ) : (
          <Empty
            icon="calendar"
            title={
              filter
                ? `이날은 ${kindName[filter]}${filter === "date" ? "가" : "이"} 없어요`
                : "아직 등록된 일정이 없어요"
            }
            action={
              <button className="link" onClick={addEvent}>
                이날 일정 추가 <Icon name="plus" size={15} />
              </button>
            }
          />
        )}
      </Section>
    </>
  );
}
export function Dates() {
  const { space, open, today } = useRoom();
  const [showPlaces, setShowPlaces] = useState(false);
  const [mode, setMode] = useState("계획"),
    [cat, setCat] = useState<Category | "전체">("전체");
  const items = space.plans
    .filter(
      (p) =>
        p.kind === "date" &&
        (cat === "전체" || cat === p.category) &&
        (mode === "버킷리스트"
          ? !p.start_day
          : mode === "지난 데이트"
            ? p.end_day && p.end_day < today
            : p.start_day && p.end_day! >= today),
    )
    .sort((a, b) =>
      mode === "지난 데이트"
        ? (b.start_day || "").localeCompare(a.start_day || "")
        : (a.start_day || "").localeCompare(b.start_day || ""),
    );
  const isBucket = mode === "버킷리스트";
  const isPast = mode === "지난 데이트";
  function add() {
    open({
      type: "edit",
      kind: "date",
      bucket: isBucket,
      category: cat === "전체" ? undefined : cat,
      day: isPast ? plusDays(today, -1) : today,
    });
  }
  function card(p: Plan) {
    return (
      <article className="plan-card" key={p.id}>
        <button
          className="plan-main"
          onClick={() => open({ type: "detail", id: p.id })}
        >
          <span className="plan-icon">
            <Icon name={isBucket ? "flag" : "date"} />
          </span>
          <span>
            <small>
              {p.category}
              {p.start_day ? " · " + pretty(p.start_day) : ""}
            </small>
            <strong>{p.title}</strong>
            {p.stops.length > 0 && (
              <span className="muted">
                {p.stops.map((s) => s.name).join(" → ")}
              </span>
            )}
          </span>
          <Icon name="right" size={17} />
        </button>
        {isBucket && (
          <button
            className="link schedule"
            onClick={() => open({ type: "edit", plan: p, day: today })}
          >
            데이트로 잡기 <Icon name="arrow" size={16} />
          </button>
        )}
      </article>
    );
  }
  if (showPlaces)
    return (
      <Places
        leave={() => {
          setShowPlaces(false);
          window.scrollTo(0, 0);
        }}
      />
    );
  return (
    <>
      <PageHead title="데이트">
        <button className="primary" onClick={add}>
          <Icon name="plus" size={16} />
          {isBucket ? "버킷 추가" : isPast ? "지난 데이트 기록" : "데이트 추가"}
        </button>
      </PageHead>
      <div className="seg">
        {["계획", "버킷리스트", "지난 데이트"].map((s) => (
          <button aria-pressed={mode === s} key={s} onClick={() => setMode(s)}>
            {s}
          </button>
        ))}
      </div>
      {space.couple.places_revision != null && (
        <PlaceEntry
          show={() => {
            setShowPlaces(true);
            window.scrollTo(0, 0);
          }}
        />
      )}
      <div className="chips scroll">
        {(["전체", ...categories] as const).map((c) => (
          <button aria-pressed={cat === c} onClick={() => setCat(c)} key={c}>
            {c}
          </button>
        ))}
      </div>
      <Section
        title={
          isBucket
            ? "함께 하고 싶은 것"
            : mode === "계획"
              ? "다가오는 데이트"
              : "함께 다녀온 곳"
        }
      >
        {items.length ? (
          <div className="stack">{items.map(card)}</div>
        ) : (
          <Empty
            icon={isBucket ? "flag" : "date"}
            title={
              cat !== "전체"
                ? "이 분류의 기록이 없어요"
                : isBucket
                  ? "가고 싶은 곳을 담아 보세요"
                  : mode === "계획"
                    ? "다음 데이트를 정해 보세요"
                    : "지난 데이트가 여기에 모여요"
            }
            action={
              cat !== "전체" ? (
                <button className="secondary" onClick={() => setCat("전체")}>
                  모든 분류 보기
                </button>
              ) : (
                <button className="secondary" onClick={add}>
                  {isBucket ? "버킷리스트에 담기" : isPast ? "지난 데이트 기록하기" : "데이트 등록하기"}
                </button>
              )
            }
          />
        )}
      </Section>
    </>
  );
}
