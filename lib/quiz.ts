import { questions as originals, type Answer } from "./model.ts";
import additions from "./quizData.json" with { type: "json" };

type Bilingual = { ko: string; ru: string };
export type QuizMode = "balance" | "guess" | "talk";
export type QuizQuestion = {
  id: string;
  mode: QuizMode;
  question: Bilingual;
  choices: (Bilingual & { id: "a" | "b" })[];
};
export type QuizRound = QuizQuestion & {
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
  mode: QuizMode | "all";
  drafts: Record<string, QuizDraft>;
};

export function resumeQuiz(session: QuizSession | null | undefined, uid: string, couple: string) {
  return session?.uid === uid && session.couple === couple ? session : undefined;
}

const originalRu: Record<string, { question: string; choices?: [string, string] }> = {
  walk: {
    question: "С чего начнём первый день путешествия?",
    choices: ["Прогуляемся без плана", "Сразу пойдём в ресторан, где у нас бронь"],
  },
  photo: {
    question: "Если оставить только одно фото, то какое?",
    choices: ["Селфи, где мы вместе смеёмся", "Мой портрет твоими глазами"],
  },
  weekend: {
    question: "Где проведём дождливые выходные?",
    choices: ["Дома за фильмом", "В кафе у окна"],
  },
  first: { question: "В какой момент тебе впервые стало легко и спокойно со мной?" },
  language: { question: "Какому выражению тебе особенно хочется меня научить?" },
  next: { question: "Что нам обязательно стоит попробовать вместе в следующей поездке?" },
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
export const quiz = [...legacy, ...(additions as QuizQuestion[])];

// A shared cycle keyed only by ID and the Seoul calendar date. Interleave
// modes so two people don't spend a month on just one kind of question.
const dailyIds = quiz.map(q => q.id).sort();
export function questionOfDay(seoulDay: string) {
  const days = Math.floor(Date.parse(seoulDay + "T00:00:00Z") / 86400000);
  return dailyIds[((days * 23) % dailyIds.length + dailyIds.length) % dailyIds.length];
}

export function quizRounds(answers: Answer[], uid: string, partnerId: string): QuizRound[] {
  const mine = new Map<string, Answer>(), theirs = new Map<string, Answer>();
  for (const row of answers) {
    if (row.author_id === uid) mine.set(row.question, row);
    if (row.author_id === partnerId) theirs.set(row.question, row);
  }
  return quiz.map(q => {
    const own = mine.get(q.id);
    // RLS already enforces this. Never derive a hint from a peer-only row.
    const other = own ? theirs.get(q.id) : undefined;
    return { ...q, mine: own, other, status: !own ? "open" : other ? "together" : "waiting" };
  });
}

export function nextOpen(rounds: QuizRound[], currentId: string) {
  const start = rounds.findIndex(q => q.id === currentId);
  return [...rounds.slice(start + 1), ...rounds.slice(0, Math.max(0, start))]
    .find(q => q.status === "open");
}

export function answerText(q: QuizQuestion, value: string, lang: keyof Bilingual) {
  if (q.mode === "talk") return value;
  const choice = q.choices.find(c => c.id === value) ??
    legacy.find(item => item.id === q.id)?.choices.find(c => c.ko === value);
  return choice?.[lang] ?? value;
}

export function predictionHit(q: QuizRound, side: "mine" | "other") {
  if (q.mode !== "guess" || !q.mine || !q.other) return null;
  const prediction = q[side]?.prediction;
  const actual = side === "mine" ? q.other.body : q.mine.body;
  if (!q.choices.some(c => c.id === prediction) || !q.choices.some(c => c.id === actual))
    return null;
  return prediction === actual;
}

export function quizSubmission(q: QuizQuestion, draft: QuizDraft) {
  const { body, prediction } = draft;
  if (q.mode === "talk") {
    if (!body.trim() || Array.from(body).length > 240) return null;
  } else if (!q.choices.some(c => c.id === body)) return null;
  if (q.mode === "guess") {
    if (!q.choices.some(c => c.id === prediction)) return null;
  } else if (prediction != null) return null;
  return { question: q.id, body, prediction: prediction ?? null };
}
