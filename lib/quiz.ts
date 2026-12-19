import { questions as originals, type Answer } from "./model.ts";
import additions from "./quizData.json" with { type: "json" };

import expansion from "./quizExpansion.json" with { type: "json" };
import { legacyTopics } from "./quizTopics.ts";

type Bilingual = { ko: string; ru: string };
export type QuizMode = "balance" | "guess" | "talk" | "who";
export type QuizQuestion = {
  id: string;
  mode: QuizMode;
  question: Bilingual;
  choices: (Bilingual & {
    id: "a" | "b" | "member_1" | "member_2" | "both" | "neither";
  })[];
};
export type Card = QuizQuestion & {
  category: string;
  level: number;
  tags: string[];
  defaultRandom: boolean;
};
export type QuizRound = Card & {
  mine?: Answer;
  other?: Answer;
  status: "open" | "waiting" | "together";
};
export type QuizDraft = {
  body: string;
  prediction?: string;
  predicting?: boolean;
};
export type QuizSession = {
  uid: string;
  couple: string;
  pinned?: string;
  skipped?: string[];
  mode: QuizMode | "all";
  drafts: Record<string, QuizDraft>;
};

export function resumeQuiz(
  session: QuizSession | null | undefined,
  uid: string,
  couple: string,
) {
  return session?.uid === uid && session.couple === couple
    ? session
    : undefined;
}

const originalRu: Record<
  string,
  { question: string; choices?: [string, string] }
> = {
  walk: {
    question: "С чего начнём первый день путешествия?",
    choices: [
      "Прогуляемся без плана",
      "Сразу пойдём в ресторан, где у нас бронь",
    ],
  },
  photo: {
    question: "Если оставить только одно фото, то какое?",
    choices: ["Селфи, где мы вместе смеёмся", "Мой портрет твоими глазами"],
  },
  weekend: {
    question: "Где проведём дождливые выходные?",
    choices: ["Дома за фильмом", "В кафе у окна"],
  },
  first: {
    question: "В какой момент тебе впервые стало легко и спокойно со мной?",
  },
  language: {
    question: "Какому выражению тебе особенно хочется меня научить?",
  },
  next: {
    question:
      "Что нам обязательно стоит попробовать вместе в следующей поездке?",
  },
};

const legacy: QuizQuestion[] = originals.map(({ id, text, choices }) => ({
  id,
  mode: choices.length ? "balance" : "talk",
  question: { ko: text, ru: originalRu[id].question },
  choices: choices.map((ko, index) => ({
    id: index === 0 ? "a" : "b",
    ko,
    ru: originalRu[id].choices![index],
  })),
}));
export const legacyQuiz: Card[] = [
  ...legacy,
  ...(additions as QuizQuestion[]),
].map((q) => {
  const category = legacyTopics[q.id];
  const level =
    q.mode === "balance" || ["absurd", "tease"].includes(category) ? 1 : 2;
  return {
    ...q,
    category,
    level,
    defaultRandom: true,
    tags: [
      level === 1 ? "light" : "discover",
      q.mode === "balance"
        ? "dilemma"
        : category === "tease"
          ? "playful"
          : "sweet",
    ],
  };
});
export const quiz: Card[] = [...legacyQuiz, ...(expansion as Card[])];
export const ordinary = quiz.filter((q) => q.defaultRandom);

// A versioned deterministic shuffle followed by a one-day step visits every
// eligible card once. Neither account's progress is part of this calculation.
function shuffleKey(id: string) {
  let seed = 600;
  for (const ch of id) seed = Math.imul(seed ^ ch.charCodeAt(0), 16777619);
  return Math.imul(seed ^ (seed >>> 16), 2246822519) >>> 0;
}
const dailyIds = ordinary
  .map((q) => q.id)
  .sort((a, b) => shuffleKey(a) - shuffleKey(b) || (a < b ? -1 : 1));
export function questionOfDay(seoulDay: string) {
  const days = Math.floor(Date.parse(seoulDay + "T00:00:00Z") / 86400000);
  return dailyIds[
    ((days % dailyIds.length) + dailyIds.length) % dailyIds.length
  ];
}

export type QuizPrefs = {
  stars: string[];
  snoozed: Record<string, number>;
  recent: string[];
  topics: string[];
};
export const emptyPrefs: QuizPrefs = {
  stars: [],
  snoozed: {},
  recent: [],
  topics: [],
};
export const snoozeMs = 48 * 3600000;
export function quizPrefsKey(couple: string, uid: string) {
  return "saitnal:quiz-prefs:v1:" + couple + ":" + uid;
}
export function readPrefs(key: string): QuizPrefs {
  try {
    const p = JSON.parse(localStorage.getItem(key) || "{}");
    const strings = (a: unknown) =>
      Array.isArray(a) ? a.filter((v) => typeof v === "string") : [];
    return {
      stars: strings(p.stars),
      recent: strings(p.recent).slice(0, 5),
      topics: strings(p.topics).slice(0, 3),
      snoozed: p.snoozed ?? {},
    };
  } catch {
    return emptyPrefs;
  }
}
export type QuizFilter = {
  mode: QuizMode | "all";
  category: string;
  tag: string;
  level: number;
  starred: boolean;
};
export const resetFilters: QuizFilter = {
  mode: "all",
  category: "",
  tag: "",
  level: 0,
  starred: false,
};
export function matches(q: Card, f: QuizFilter, prefs: QuizPrefs) {
  return (
    (f.mode === "all" || f.mode === q.mode) &&
    (!f.category || f.category === q.category) &&
    (!f.tag || q.tags.includes(f.tag)) &&
    (!f.starred || prefs.stars.includes(q.id)) &&
    (q.level === 4
      ? f.category === "intimate" && f.level === 4
      : f.level
        ? q.level === f.level
        : q.defaultRandom)
  );
}
export function nightWeight(q: Card, now: number) {
  const hour = (new Date(now).getUTCHours() + 9) % 24;
  return (hour >= 22 || hour < 1) && q.tags.includes("night") ? 1.5 : 1;
}
const motifs = [
  "사진",
  "필름",
  "통화",
  "영화",
  "음식",
  "노래",
  "카페",
  "마법",
  "손잡",
  "취미",
  "여행",
  "어릴",
  "선물",
  "기차",
  "동물",
  "포옹",
  "데이트",
  "장난",
  "꿈",
  "숙소",
  "운동",
];
export function draw(
  pool: QuizRound[],
  recent: Card[],
  now: number,
  rand = Math.random,
) {
  const categories = new Set(recent.slice(0, 2).map((q) => q.category));
  const avoid = motifs.filter((m) =>
    recent.some((q) => q.question.ko.includes(m)),
  );
  const fresh = pool.filter((q) => !categories.has(q.category));
  const base = fresh.length ? fresh : pool;
  const different = base.filter(
    (q) => !avoid.some((m) => q.question.ko.includes(m)),
  );
  const items = different.length ? different : base;
  let ticket = rand() * items.reduce((sum, q) => sum + nightWeight(q, now), 0);
  return items.find((q) => (ticket -= nightWeight(q, now)) < 0) ?? items.at(-1);
}
export function candidates(
  rounds: QuizRound[],
  f: QuizFilter,
  prefs: QuizPrefs,
  now: number,
) {
  return rounds.filter(
    (q) =>
      q.status === "open" &&
      matches(q, f, prefs) &&
      !(prefs.snoozed[q.id] > now),
  );
}

export function quizRounds(
  answers: Answer[],
  uid: string,
  partnerId: string,
  cards: Card[] = quiz,
): QuizRound[] {
  const mine = new Map<string, Answer>(),
    theirs = new Map<string, Answer>();
  for (const row of answers) {
    if (row.author_id === uid) mine.set(row.question, row);
    if (row.author_id === partnerId) theirs.set(row.question, row);
  }
  return cards.map((q) => {
    const own = mine.get(q.id);
    // RLS already enforces this. Never derive a hint from a peer-only row.
    const other = own ? theirs.get(q.id) : undefined;
    return {
      ...q,
      mine: own,
      other,
      status: !own ? "open" : other ? "together" : "waiting",
    };
  });
}

export function nextOpen(rounds: QuizRound[], currentId: string) {
  const start = rounds.findIndex((q) => q.id === currentId);
  return [
    ...rounds.slice(start + 1),
    ...rounds.slice(0, Math.max(0, start)),
  ].find((q) => q.status === "open");
}

export function answerText(
  q: QuizQuestion,
  value: string,
  lang: keyof Bilingual,
) {
  if (q.mode === "talk") return value;
  const choice =
    q.choices.find((c) => c.id === value) ??
    legacy
      .find((item) => item.id === q.id)
      ?.choices.find((c) => c.ko === value);
  return choice?.[lang] ?? value;
}

export function predictionHit(q: QuizRound, side: "mine" | "other") {
  if (q.mode !== "guess" || !q.mine || !q.other) return null;
  const prediction = q[side]?.prediction;
  const actual = side === "mine" ? q.other.body : q.mine.body;
  if (
    !q.choices.some((c) => c.id === prediction) ||
    !q.choices.some((c) => c.id === actual)
  )
    return null;
  return prediction === actual;
}

export function quizSubmission(q: QuizQuestion, draft: QuizDraft) {
  const { body, prediction } = draft;
  if (q.mode === "talk") {
    if (!body.trim() || Array.from(body).length > 240) return null;
  } else if (!q.choices.some((c) => c.id === body)) return null;
  if (q.mode === "guess") {
    if (!q.choices.some((c) => c.id === prediction)) return null;
  } else if (prediction != null) return null;
  return { question: q.id, body, prediction: prediction ?? null };
}

// Only explicit invitations are public. The database intentionally conceals
// both the contents and existence of a partner's answer until I submit.
export function playQueue(
  rounds: QuizRound[],
  daily: string,
  invitations: string[],
  drafts: Record<string, QuizDraft>,
  skipped: string[],
  mode: QuizMode | "all" = "all",
) {
  function rank(q: QuizRound) {
    const later = skipped.indexOf(q.id);
    if (later !== -1) return 10 + later;
    if (invitations.includes(q.id)) return 0;
    if (drafts[q.id]?.body) return 1;
    if (q.id === daily) return 2;
    return 3;
  }
  return rounds
    .filter((q) => q.status === "open")
    .sort((a, b) => {
      // A chosen mode is a preference. Continue with the other modes once exhausted.
      const group = (q: QuizRound) => Number(mode !== "all" && q.mode !== mode);
      return group(a) - group(b) || rank(a) - rank(b);
    });
}

export function sameChoice(q: QuizRound) {
  if (!q.mine || !q.other) return null;
  if (q.mode === "who") {
    const ids = q.choices.map((c) => String(c.id));
    return ids.includes(q.mine.body) && ids.includes(q.other.body)
      ? q.mine.body === q.other.body
      : null;
  }
  if (q.mode !== "balance") return null;
  const choice = (v: string) =>
    q.choices.find((c) => c.ko === answerText(q, v, "ko"))?.id;
  const a = choice(q.mine.body),
    b = choice(q.other.body);
  return a && b ? a === b : null;
}

// The existing answer rows have no timestamp. Keep local receipt times
// separate from submission dates. Never persist answer text or forecasts.
export type QuizMark = { sent?: number; arrived?: number; seen?: boolean };
export type QuizMarks = Record<string, QuizMark>;
export function quizHistory(
  rounds: QuizRound[],
  tab: "waiting" | "together",
  marks: QuizMarks,
) {
  const time = (id: string) =>
    (tab === "waiting" ? marks[id]?.sent : marks[id]?.arrived) ?? 0;
  return rounds
    .filter((q) => q.status === tab)
    .sort((a, b) => time(b.id) - time(a.id));
}
