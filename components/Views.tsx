"use client";
import { useMemo, useRef, useLayoutEffect, useState } from "react";
import { agenda, type Occurrence } from "../lib/agenda";
import { distance, monthDays, monthStart, plusDays } from "../lib/calendar";
import {
  categories,
  kindName,
  type Category,
  type Plan,
  type Kind,
  type RecentAlbum,
} from "../lib/model";
import { recentAlbums } from "../lib/album";
import { useSignedUrl } from "./useSignedUrl";
import { Empty, Icon, Section, SignedMedia } from "./ui";
import { WelcomeScene } from "./WelcomeScene";
import type { useWelcome } from "./useWelcome";
import { useRoom } from "./room";
import styles from "./Everyday.module.css";
import dynamic from "next/dynamic";
import dates from "./Places.module.css";
import { useLocale } from "./Language";
import { eventTitle, ruCount, type Label } from "../lib/language";
function MapLoading() {
  const { t } = useLocale();
  return (
    <p role="status">{t("맛집 지도를 열고 있어요…", "Загружаем карту…")}</p>
  );
}

const Places = dynamic(() => import("./Places").then((m) => m.Places), {
  loading: () => <MapLoading />,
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
  const { label } = useLocale();
  return (
    <span className={"kind " + kind}>
      <span aria-hidden="true">{kindMark[kind]}</span>
      {label(kindName[kind])}
    </span>
  );
}

function memoryFormat(locale: string) {
  return new Intl.DateTimeFormat(locale, {
    timeZone: "UTC",
    month: "long",
    day: "numeric",
  });
}

function MemoryPhoto({ path, video }: { path: string | null; video: boolean }) {
  const { url, retry } = useSignedUrl(path);
  const [failedUrl, setFailedUrl] = useState("");
  return (
    <span className={styles.cover}>
      {url && url !== failedUrl ? (
        <img
          src={url}
          alt=""
          loading="lazy"
          decoding="async"
          onError={() => {
            if (!failedUrl) retry();
            setFailedUrl(url);
          }}
        />
      ) : (
        <Icon name={video ? "play" : "album"} size={26} />
      )}
      {video && url && url !== failedUrl && (
        <span className={styles.play}>
          <Icon name="play" size={18} />
        </span>
      )}
    </span>
  );
}

function MemoryCard({
  group,
  paths,
}: {
  group: RecentAlbum;
  paths: Map<string, string | null>;
}) {
  const { t, locale, date: pretty } = useLocale();
  const { space, go } = useRoom();
  const { planId, coverId, photos, videos } = group;
  const plan = space.plans.find((p) => p.id === planId);
  if (!plan) return null;
  const ids = group.coverIds?.length ? group.coverIds : [coverId];
  const counts = [
    photos ? t(`사진 ${photos}장`, `${photos} фото`) : "",
    videos ? t(`동영상 ${videos}개`, `${videos} видео`) : "",
  ]
    .filter(Boolean)
    .join(" · ");
  const title = plan.title;
  const start = plan?.start_day;
  const end = plan?.end_day;
  return (
    <button
      type="button"
      className={styles.memory}
      data-memory={plan.id}
      onClick={() => go("album", { albumPlanId: planId })}
    >
      <span className={styles.stack} data-count={ids.length} aria-hidden="true">
        {ids.map((id) => (
          <MemoryPhoto key={id} path={paths.get(id) ?? null} video={!photos} />
        ))}
        {photos + videos > ids.length && (
          <span className={styles.remaining}>
            +{photos + videos - ids.length}
          </span>
        )}
      </span>
      <span className={styles.memoryText}>
        {start && (
          <time dateTime={start}>
            {end && end !== start
              ? memoryFormat(locale).formatRange(new Date(start), new Date(end))
              : pretty(start)}
          </time>
        )}
        <strong>{title}</strong>
        <small>{counts}</small>
      </span>
      <Icon name="right" size={16} />
    </button>
  );
}

export function Home({ welcome }: { welcome: ReturnType<typeof useWelcome> }) {
  const { lang, t, locale, date: pretty, label } = useLocale();
  const { space, today, open, go } = useRoom();
  const days = distance(space.couple.start_day, today) + 1;
  function remaining(date: string) {
    const n = distance(today, date);
    return n === 0
      ? t("오늘", "Сегодня")
      : t(
          n.toLocaleString(locale) + "일 남음",
          "Через " +
            n.toLocaleString(locale) +
            " " +
            ruCount(n, "день", "дня", "дней"),
        );
  }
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
  const recent = useMemo(
    () =>
      recentAlbums(space.mediaIndex, {
        plans: space.plans,
        today,
        linked: space.linkedPlans,
      }),
    [space.mediaIndex, space.plans, space.linkedPlans, today],
  );
  const paths = useMemo(
    () => new Map(space.mediaIndex.map((m) => [m.id, m.thumbnail_path])),
    [space.mediaIndex],
  );
  const past = space.plans
    .filter((p) => p.kind === "date" && p.end_day && p.end_day < today)
    .sort((a, b) => b.end_day!.localeCompare(a.end_day!))
    .slice(0, 3);
  const latestMoments = space.moments
    .map((m) => ({ m, p: space.plans.find((p) => p.id === m.plan_id) }))
    .filter((x) => x.p)
    .sort((a, b) => (b.p!.start_day || "").localeCompare(a.p!.start_day || ""))
    .slice(0, 2);
  return (
    <>
      <section className="postcard" aria-label={t("우리의 오늘", "Наш день")}>
        <WelcomeScene {...welcome} />
        <div className="together-since">
          {space.couple.cover_path && (
            <SignedMedia
              className="couple-photo"
              path={space.couple.cover_path}
              mime="image/jpeg"
              alt={t("우리의 커플 사진", "Фото пары")}
            />
          )}
          <div>
            <strong>
              {t("함께한 지 ", "Вместе ")}
              <b>{days.toLocaleString(locale)}</b>
              {t("일째", " " + ruCount(days, "день", "дня", "дней"))}
            </strong>
            <small>
              {t("", "С ")}
              {new Intl.DateTimeFormat(locale, {
                year: "numeric",
                month: "long",
                day: "numeric",
                timeZone: "UTC",
              }).format(new Date(space.couple.start_day + "T00:00:00Z"))}
              {t("부터", "")}
            </small>
          </div>
          <time dateTime={today}>{pretty(today)}</time>
        </div>
      </section>
      <div className="summary-grid">
        <Section title={t("다음 데이트", "Скоро")}>
          {upcoming ? (
            <button
              className="summary"
              onClick={() => open({ type: "detail", id: upcoming.id })}
            >
              <span className="mini-pill">
                {upcoming.start_day! < today
                  ? t("진행 중", "Уже идёт")
                  : remaining(upcoming.start_day!)}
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
              <strong>{t("데이트 등록하기", "План встречи")}</strong>
              <small>
                {t("만날 날을 정해 봐요", "Выберем день")}{" "}
                <Icon name="arrow" size={14} />
              </small>
            </button>
          )}
        </Section>
        <Section title={t("다가오는 기념일", "Особая дата")}>
          <button
            className="summary lilac"
            onClick={() =>
              anniversary?.plan
                ? open({
                    type: "detail",
                    id: anniversary.plan.id,
                    occurrence: anniversary.day,
                  })
                : go("calendar", { day: anniversary?.day })
            }
          >
            <span className="mini-pill">
              {anniversary ? remaining(anniversary.day) : label("기념일")}
            </span>
            <strong>
              {anniversary
                ? eventTitle(lang, anniversary)
                : t("기념일 보기", "Все даты")}
            </strong>
            <small>
              {anniversary
                ? pretty(anniversary.day)
                : t("우리 캘린더", "Наш календарь")}
            </small>
          </button>
        </Section>
      </div>
      <Section
        title={t("최근 추억", "Недавние моменты")}
        action={
          <button className="link" onClick={() => go("album")}>
            {t("앨범 보기", "В альбом")} <Icon name="right" size={14} />
          </button>
        }
      >
        {recent.length > 0 ? (
          <div className={styles.memories}>
            {recent.map((group) => (
              <MemoryCard key={group.planId} group={group} paths={paths} />
            ))}
          </div>
        ) : (
          <Empty
            icon="album"
            title={t(
              "데이트에 사진을 연결하면 여기에 모여요",
              "Здесь появятся фото со свиданий",
            )}
            action={
              <button
                className="secondary"
                onClick={() => open({ type: "upload" })}
              >
                <Icon name="plus" size={16} />{" "}
                {t("사진·영상 올리기", "Загрузить фото и видео")}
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
        <Section title={t("최근 데이트", "Недавние свидания")}>
          <div className="card list">
            {past.map((plan) => (
              <button
                key={plan.id}
                className="list-row"
                onClick={() => open({ type: "detail", id: plan.id })}
              >
                <small>{pretty(plan.start_day!)}</small>
                <strong>{plan.title}</strong>
                <Icon name="right" size={16} />
              </button>
            ))}
          </div>
        </Section>
      )}
    </>
  );
}
export function Calendar({ initialDay }: { initialDay?: string }) {
  const { lang, t, locale, date: pretty, label, categoryLabel } = useLocale();
  const { space, today, open, browsing } = useRoom();
  const [prior, remember] = useState(() =>
    initialDay ? browsing.current.calendar : undefined,
  );
  const [selected, setSelected] = useState(
      initialDay ?? browsing.current.calendar?.selected ?? today,
    ),
    [month, setMonth] = useState(
      initialDay
        ? monthStart(initialDay)
        : (browsing.current.calendar?.month ?? monthStart(today)),
    ),
    [filter, setFilter] = useState<Kind | null>(
      initialDay ? null : (browsing.current.calendar?.filter ?? null),
    );
  useLayoutEffect(() => {
    browsing.current.calendar = { selected, month, filter };
  }, [browsing, selected, month, filter]);
  const days = monthDays(month);
  const all = agenda(
    space.plans,
    space.couple.start_day,
    days[0],
    days[days.length - 1],
    space.members,
  );
  const visible = filter ? all.filter((a) => a.kind === filter) : all;
  const unfiltered = all.filter((a) => a.day <= selected && a.end >= selected);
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
    const author =
      e.kind === "personal"
        ? space.members.find((m) => m.user_id === e.plan?.author_id)
        : undefined;
    const content = (
      <>
        <KindTag kind={e.kind} />
        <strong>
          {eventTitle(lang, e)}
          {e.kind === "date" && e.plan && e.plan.category !== "데이트" && (
            <small className={styles.author}>
              {categoryLabel(e.plan.category)}
            </small>
          )}
          {author && <small className={styles.author}>{author.nickname}</small>}
        </strong>
        {e.plan ? (
          <Icon name="right" size={16} />
        ) : (
          <small>{t("자동 기념일", "Автоматически")}</small>
        )}
      </>
    );
    return e.plan ? (
      <button
        className="list-row"
        key={e.id}
        onClick={() => open({ type: "detail", id: e.id, occurrence: e.day })}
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
      {prior && (
        <button
          className="link"
          onClick={() => {
            setSelected(prior.selected);
            setMonth(prior.month);
            setFilter(prior.filter);
            remember(undefined);
          }}
        >
          {t("이전 날짜와 필터로", "К прежней дате и фильтру")}
        </button>
      )}
      <PageHead title={t("커플 캘린더", "Календарь")}>
        <button className="primary" onClick={addEvent}>
          <Icon name="plus" size={16} /> {t("일정 추가", "Добавить")}
        </button>
      </PageHead>
      <section className="calendar-card card">
        <div className="month-bar">
          <h2>
            {new Intl.DateTimeFormat(locale, {
              timeZone: "UTC",
              year: "numeric",
              month: "long",
            })
              .format(new Date(month))
              .replace(/^./u, (ch) => ch.toLocaleUpperCase(locale))}
          </h2>
          <div>
            <button className="link" onClick={() => clickDay(today)}>
              {t("오늘", "Сегодня")}
            </button>
            <button
              className="icon-btn"
              aria-label={t("이전 달", "Предыдущий месяц")}
              onClick={() => move(-1)}
            >
              <Icon name="left" />
            </button>
            <button
              className="icon-btn"
              aria-label={t("다음 달", "Следующий месяц")}
              onClick={() => move(1)}
            >
              <Icon name="right" />
            </button>
          </div>
        </div>
        <div className="calendar-grid">
          {(lang === "ru"
            ? ["Вс", "Пн", "Вт", "Ср", "Чт", "Пт", "Сб"]
            : ["일", "월", "화", "수", "목", "금", "토"]
          ).map((w) => (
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
                  (items.map((i) => eventTitle(lang, i)).join(", ") ||
                    t("일정 없음", "Нет планов"))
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
      <div
        className={"chips " + styles.calendarFilters}
        role="group"
        aria-label={t("일정 종류로 보기", "Тип события")}
      >
        <button aria-pressed={filter === null} onClick={() => setFilter(null)}>
          {label("전체")}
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
            {t(`다른 일정 ${hidden}개도 보기`, `Показать ещё ${hidden}`)}{" "}
            <Icon name="right" size={15} />
          </button>
        )}
        {selectedEvents.length ? (
          <div className="card list">{selectedEvents.map(eventRow)}</div>
        ) : (
          <Empty
            icon="calendar"
            title={
              filter
                ? t(
                    `이날은 ${kindName[filter]}${filter === "date" ? "가" : "이"} 없어요`,
                    {
                      date: "В этот день нет свиданий",
                      anniversary: "Нет особых дат",
                      personal: "Личных планов нет",
                    }[filter],
                  )
                : t("아직 등록된 일정이 없어요", "Планов пока нет")
            }
            action={
              <button className="link" onClick={addEvent}>
                {t("이날 일정 추가", "Добавить событие")}{" "}
                <Icon name="plus" size={15} />
              </button>
            }
          />
        )}
      </Section>
    </>
  );
}
const categoryFilters = ["전체", ...categories] as const;

export function Dates() {
  const { label, categoryLabel, t, date: pretty } = useLocale();
  const { space, open, today } = useRoom();
  const [mapOpened, setMapOpened] = useState(false);
  const [tab, setTab] = useState("계획"),
    [past, setPast] = useState(false),
    [planCat, setPlanCat] = useState<Category | "전체">("전체"),
    [bucketCat, setBucketCat] = useState<Category | "전체">("전체");
  const isBucket = tab === "버킷리스트";
  const cat = isBucket ? bucketCat : planCat,
    setCat = isBucket ? setBucketCat : setPlanCat;
  const chips = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = chips.current,
      current = el?.querySelector<HTMLElement>("[aria-pressed=true]");
    if (el && current)
      el.scrollLeft +=
        current.getBoundingClientRect().left -
        el.getBoundingClientRect().left -
        (el.clientWidth - current.offsetWidth) / 2;
  }, [cat, tab, label]);
  const isPast = !isBucket && past;
  const hasPlaces = space.couple.places_revision != null;
  const mapActive = hasPlaces && tab === "맛집 지도";
  const items = space.plans
    .filter(
      (p) =>
        !mapActive &&
        p.kind === "date" &&
        (cat === "전체" || cat === p.category) &&
        (p.start_day
          ? !isBucket && (p.end_day ?? p.start_day) < today === isPast
          : isBucket),
    )
    .sort((a, b) =>
      isPast
        ? (b.start_day || "").localeCompare(a.start_day || "")
        : (a.start_day || "").localeCompare(b.start_day || ""),
    );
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
              {categoryLabel(p.category)}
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
            {t("데이트로 잡기", "Назначить свидание")}{" "}
            <Icon name="arrow" size={16} />
          </button>
        )}
      </article>
    );
  }
  return (
    <div className={dates.dates} data-map={mapActive}>
      <h1 className="sr-only">{label("데이트")}</h1>
      <div
        className={"seg " + dates.dateTabs}
        role="group"
        aria-label={t("데이트 메뉴", "Свидания")}
      >
        {["계획", ...(hasPlaces ? ["맛집 지도"] : []), "버킷리스트"].map(
          (name) => (
            <button
              aria-pressed={tab === name}
              key={label(name as Label)}
              onClick={() => {
                if (tab === name) return;
                if (name === "맛집 지도") setMapOpened(true);
                setTab(name);
                window.scrollTo(0, 0);
              }}
            >
              {label(name as Label)}
            </button>
          ),
        )}
      </div>
      {/* Mount on first visit, then suspend gestures but keep the SDK instance. */}
      {hasPlaces && mapOpened && <Places active={mapActive} />}
      {!mapActive && (
        <section className={dates.schedule} key={tab}>
          <div className={dates.planHead}>
            {isBucket ? (
              <h2>{t("함께 하고 싶은 것", "Наши мечты")}</h2>
            ) : (
              <div
                className={dates.period}
                role="group"
                aria-label={t("데이트 시기", "Когда")}
              >
                <button aria-pressed={!past} onClick={() => setPast(false)}>
                  {t("예정된 데이트", "Будущие")}
                </button>
                <button aria-pressed={past} onClick={() => setPast(true)}>
                  {t("지난 데이트", "Прошедшие")}
                </button>
              </div>
            )}
            <button className="primary" onClick={add}>
              <Icon name="plus" size={16} />
              {isBucket
                ? t("버킷 추가", "Новая мечта")
                : isPast
                  ? t("지난 데이트 기록", "Записать")
                  : t("데이트 추가", "Добавить")}
            </button>
          </div>
          <div className={dates.categoryBar}>
            <div
              ref={chips}
              className="chips scroll"
              role="group"
              aria-label={t("분류", "Категория")}
            >
              {categoryFilters.map((c) => (
                <button
                  aria-pressed={cat === c}
                  onClick={() => setCat(c)}
                  key={c}
                >
                  {categoryLabel(c)}
                </button>
              ))}
            </div>
            <label className={dates.categoryPicker}>
              <Icon name="filter" size={20} />
              <select
                aria-label={t("분류 바로 선택", "Выбрать категорию")}
                value={cat}
                onChange={(e) => setCat(e.target.value as typeof cat)}
              >
                {categoryFilters.map((c) => (
                  <option key={c} value={c}>
                    {categoryLabel(c)}
                  </option>
                ))}
              </select>
            </label>
          </div>
          {items.length ? (
            <div className="stack">{items.map(card)}</div>
          ) : (
            <Empty
              icon={isBucket ? "flag" : "date"}
              title={
                cat !== "전체"
                  ? categoryLabel(cat) +
                    " · " +
                    t("이 분류의 기록이 없어요", "В этой категории пока пусто")
                  : isBucket
                    ? t(
                        "가고 싶은 곳을 담아 보세요",
                        "Добавь место, куда хочется пойти",
                      )
                    : isPast
                      ? t(
                          "지난 데이트가 여기에 모여요",
                          "Здесь будут прошедшие свидания",
                        )
                      : t(
                          "다음 데이트를 정해 보세요",
                          "Запланируй следующую встречу",
                        )
              }
              action={
                cat !== "전체" ? (
                  <button className="secondary" onClick={() => setCat("전체")}>
                    {t("모든 분류 보기", "Все категории")}
                  </button>
                ) : (
                  <button className="secondary" onClick={add}>
                    {isBucket
                      ? t("버킷리스트에 담기", "Добавить мечту")
                      : isPast
                        ? t(
                            "지난 데이트 기록하기",
                            "Записать прошедшее свидание",
                          )
                        : t("데이트 등록하기", "Запланировать")}
                  </button>
                )
              }
            />
          )}
        </section>
      )}
    </div>
  );
}
