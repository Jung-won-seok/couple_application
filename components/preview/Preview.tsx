"use client";

import { useEffect, useState } from "react";
import { plusDays, yearly } from "../../lib/calendar";
import {
  durations,
  eventNames,
  periods,
  seasons,
  type Celebration,
  type EventKind,
  type Period,
  type Person,
  type Season,
  type Welcome,
} from "../../lib/welcome";
import type { Action } from "../Character";
import { Brand, Icon } from "../ui";
import { WelcomeScene } from "../WelcomeScene";
import { House } from "./House";
import styles from "./Preview.module.css";

const actions: Record<Action, string> = {
  idle: "가만히 쉬기",
  wave: "손 흔들기",
  tilt: "고개 갸웃하기",
  smile: "활짝 웃기",
  walk: "산책하기",
  run: "달리기",
  look: "마주 보기",
  hold: "손잡기",
  hug: "포옹하기",
  sleep: "잠자기",
  stretch: "기지개 켜기",
  rub: "눈 비비기",
  sit: "나란히 앉기",
  gaze: "별 바라보기",
  wag: "꼬리 흔들기",
  jump: "뛰어오르기",
  ears: "귀 쫑긋하기",
  shy: "수줍게 웃기",
  play: "계절 놀이",
};

function sample(kind: EventKind, day: string, title: string = eventNames[kind]): Celebration {
  return { kind, title, day };
}

const christmas = sample("christmas", "2026-12-25");
const sampleStart = "2026-11-22";
// Birthdays are synthetic preview dates, independent of the couple's profiles.
const examples: Celebration[][] = [
  [],
  [christmas],
  [sample("wonBirthday", "2027-05-01")],
  [sample("yanaBirthday", "2027-06-01")],
  ...[100, 200, 300, 500, 1000].map((n) => [sample("milestone", plusDays(sampleStart, n - 1), n + "일")]),
  [sample("anniversary", yearly(sampleStart, 2027), "1주년")],
  [sample("valentine", "2027-02-14")],
  [sample("whiteDay", "2027-03-14")],
  [sample("newYear", "2027-01-01")],
  [christmas, sample("yanaBirthday", christmas.day)],
];

const stages = [
  {
    label: "처음",
    title: "이사 온 첫날",
    detail: "창가의 침대와 낮은 원목 탁자, 둘이 마실 따뜻한 차를 준비했어요.",
  },
  {
    label: "추억이 쌓이면",
    title: "조금씩 우리답게",
    detail: "첫 데이트엔 화분, 사진 10장엔 액자, 첫 여행엔 여행 가방이 생겨요.",
  },
  {
    label: "가득 찬 집",
    title: "함께 채운 거실",
    detail: "열 번째 데이트엔 소파가, 우리 100일엔 축음기가 놓인 수납장이 생겨요.",
  },
] as const;

type Options = {
  person: Person;
  together: boolean;
  season: Season;
  period: Period;
  event: number;
  action?: Action;
};

function SeasonIcon({ season }: { season: Season }) {
  return (
    <svg width="18" height="18" viewBox="0 0 20 20" aria-hidden="true">
      {season === "spring" && (
        <g fill="#ec98b7">
          {[0, 72, 144, 216, 288].map((turn) => (
            <ellipse key={turn} cx="10" cy="5.5" rx="3.2" ry="4.2" transform={`rotate(${turn} 10 10)`} />
          ))}
          <circle cx="10" cy="10" r="3" fill="#ffe5a1" />
        </g>
      )}
      {season === "summer" && (
        <g fill="#f2aa36" stroke="#f2aa36" strokeWidth="1.7" strokeLinecap="round">
          <circle cx="10" cy="10" r="4" />
          <path d="M10 1v1.7M10 17.3V19M1 10h1.7M17.3 10H19M3.6 3.6l1.2 1.2m10.4 10.4 1.2 1.2M3.6 16.4l1.2-1.2M15.2 4.8l1.2-1.2" />
        </g>
      )}
      {season === "autumn" && (
        <>
          <path d="M16 1C15 5 3 3 4 13Q5 18 12 16C18 14 18 8 16 1" fill="#dc8054" />
          <path d="M3 18Q6 12 13 8" fill="none" stroke="#a45435" strokeWidth="1.6" strokeLinecap="round" />
        </>
      )}
      {season === "winter" && (
        <g fill="none" stroke="#589ce2" strokeWidth="1.6" strokeLinecap="round">
          {[0, 60, 120].map((turn) => (
            <path key={turn} transform={`rotate(${turn} 10 10)`} d="M10 1V19M8 2.5l2 2 2-2M8 17.5l2-2 2 2" />
          ))}
        </g>
      )}
    </svg>
  );
}

function Seasons({ season, change }: { season: Season; change: (value: Season) => void }) {
  return (
    <fieldset>
      <legend>계절</legend>
      <div className={styles.options}>
        {(Object.keys(seasons) as Season[]).map((s) => (
          <button key={s} type="button" aria-pressed={season === s} onClick={() => change(s)}>
            <SeasonIcon season={s} /> {seasons[s]}
          </button>
        ))}
      </div>
    </fieldset>
  );
}

export function Preview() {
  const [house, setHouse] = useState(false);
  const [stage, setStage] = useState<0 | 1 | 2>(0);
  const [tree, setTree] = useState(false);
  const [config, setConfig] = useState<Options>({
    person: "won",
    season: "winter",
    period: "night",
    together: false,
    event: 0,
  });
  const [motion, setMotion] = useState<Welcome | null>(null);
  const [replay, setReplay] = useState(0);
  const events = examples[config.event];
  const { person, season, period, together, action } = config;

  useEffect(() => {
    if (!motion) return;
    const timer = window.setTimeout(() => setMotion(null), durations[motion]);
    return () => window.clearTimeout(timer);
  }, [motion, replay]);

  function change(options: Partial<Options>) {
    setMotion(null);
    setConfig((current) => ({ ...current, ...options }));
  }

  function play() {
    setMotion(events.length ? "celebrate" : together ? "meet" : "arrive");
    setReplay((v) => v + 1);
  }

  return (
    <main className={styles.preview}>
      <div className={styles.content}>
        <header className={styles.header}>
          <h1>
            <Brand />
            <span>미리보기</span>
          </h1>
          <div className={styles.switcher} role="group" aria-label="장면 선택">
            <button type="button" aria-pressed={!house} onClick={() => setHouse(false)}>
              <Icon name="spark" size={18} /> 환영 장면
            </button>
            <button
              type="button"
              aria-pressed={house}
              onClick={() => {
                setMotion(null);
                setHouse(true);
              }}
            >
              <Icon name="home" size={18} /> 둘만의 집
            </button>
          </div>
        </header>

        <div className={styles.workspace}>
          <section className={styles.canvas} aria-label={house ? "집 미리보기" : "환영 장면 미리보기"}>
            <div className={styles.sheet}>
              {house ? (
                <House stage={stage} season={season} christmas={tree} />
              ) : (
                <WelcomeScene
                  key={replay}
                  person={person}
                  season={season}
                  period={period}
                  events={events}
                  together={together}
                  motion={motion}
                  action={motion ? undefined : action}
                  skip={() => setMotion(null)}
                />
              )}
            </div>
            {house ? (
              <p className={styles.hint}>조명을 누르면 밤이 되고, 캐릭터를 누르면 둘이 꼭 안아요.</p>
            ) : (
              <div className={styles.caption}>
                <p className={styles.hint} role="status">
                  {motion ? "장면을 누르면 건너뛸 수 있어요." : "캐릭터를 톡 눌러 보세요."}
                </p>
                <button type="button" className={styles.replay} onClick={play}>
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                    <path
                      d="M4 5v6h6M4.5 10a8 8 0 1 1 1.7 7.4"
                      stroke="currentColor"
                      strokeWidth="2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  </svg>
                  환영 모션 다시 재생
                </button>
              </div>
            )}
          </section>

          <section className={styles.controls} aria-label="미리보기 설정">
            {house ? (
              <>
                <fieldset>
                  <legend>집의 성장 단계</legend>
                  <div className={styles.steps}>
                    {stages.map(({ label }, index) => (
                      <button
                        key={label}
                        type="button"
                        aria-pressed={stage === index}
                        onClick={() => setStage(index as 0 | 1 | 2)}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </fieldset>
                <div className={styles.story} aria-live="polite">
                  <h2>{stages[stage].title}</h2>
                  <p>{stages[stage].detail}</p>
                </div>
              </>
            ) : (
              <div className={styles.pair}>
                <fieldset>
                  <legend>사용자</legend>
                  <div className={styles.options}>
                    <button
                      type="button"
                      aria-pressed={person === "won"}
                      onClick={() => change({ person: "won" })}
                    >
                      원석
                    </button>
                    <button
                      type="button"
                      aria-pressed={person === "yana"}
                      onClick={() => change({ person: "yana" })}
                    >
                      야나
                    </button>
                  </div>
                </fieldset>
                <fieldset>
                  <legend>접속 상태</legend>
                  <div className={styles.options}>
                    <button
                      type="button"
                      aria-pressed={!together}
                      onClick={() => change({ together: false })}
                    >
                      혼자
                    </button>
                    <button type="button" aria-pressed={together} onClick={() => change({ together: true })}>
                      함께
                    </button>
                  </div>
                </fieldset>
              </div>
            )}

            <Seasons season={season} change={(season) => change({ season })} />
            {house ? (
              <label className={styles.tree}>
                <input type="checkbox" checked={tree} onChange={(e) => setTree(e.target.checked)} />
                크리스마스 장식
              </label>
            ) : (
              <>
                <fieldset>
                  <legend>시간대</legend>
                  <div className={styles.options}>
                    {(Object.keys(periods) as Period[]).map((p) => (
                      <button
                        key={p}
                        type="button"
                        aria-pressed={period === p}
                        onClick={() => change({ period: p })}
                      >
                        {periods[p]}
                      </button>
                    ))}
                  </div>
                </fieldset>
                <label className={styles.select}>
                  기념일
                  <select
                    value={config.event}
                    onChange={(e) => {
                      const event = Number(e.target.value);
                      setTree(examples[event].some((item) => item.kind === "christmas"));
                      change({ event });
                    }}
                  >
                    {examples.map((items, i) => (
                      <option key={i} value={i}>
                        {items.map((item) => item.title).join(" + ") || "평소"}
                      </option>
                    ))}
                  </select>
                </label>
                <label className={styles.select}>
                  캐릭터 동작
                  <select
                    value={action ?? ""}
                    onChange={(e) => change({ action: (e.target.value || undefined) as Action | undefined })}
                  >
                    <option value="">장면에 맞춰 자동으로</option>
                    {Object.entries(actions).map(([key, name]) => (
                      <option key={key} value={key}>
                        {name}
                      </option>
                    ))}
                  </select>
                </label>
              </>
            )}
          </section>
        </div>
      </div>
    </main>
  );
}
