import { privateIds } from "../lib/quizTopics";
import { useEffect, useState } from "react";
import { quiz, type QuizMarks, type QuizRound } from "../lib/quiz";

// QuizPanel is keyed by both IDs, so switching accounts starts with fresh state.
function read(key: string): QuizMarks {
  const result: QuizMarks = {};
  try {
    const data = JSON.parse(localStorage.getItem(key) || "{}");
    for (const id of [...quiz.map((q) => q.id), ...privateIds]) {
      const item = data?.[id];
      if (!item) continue;
      const valid = (n: unknown) =>
        typeof n === "number" && n > 0 && Number.isFinite(new Date(n).getTime()) ? n : undefined;
      result[id] = {
        sent: valid(item.sent),
        arrived: valid(item.arrived),
        seen: item.seen === true,
      };
    }
  } catch {
    /* Storage is optional. */
  }
  return result;
}

export function useQuizMarks(key: string, rounds: QuizRound[], visible?: string) {
  const [marks, setMarks] = useState(() => read(key));
  useEffect(() => {
    try {
      localStorage.setItem(key, JSON.stringify(marks));
    } catch {
      /* memory only */
    }
  }, [marks, key]);
  useEffect(() => {
    const now = Date.now();
    const pending = rounds.filter(
      (q) => q.other && (!marks[q.id]?.arrived || (q.id === visible && !marks[q.id]?.seen)),
    );
    if (!pending.length) return;
    setMarks((prev) => {
      const next = { ...prev };
      for (const { id } of pending) {
        const old = prev[id];
        next[id] = { ...old, arrived: old?.arrived ?? now, seen: old?.seen || id === visible };
      }
      return next;
    });
  }, [marks, rounds, visible]);
  return {
    marks,
    sent: (id: string) => {
      const now = Date.now();
      setMarks((prev) => ({ ...prev, [id]: { ...prev[id], sent: now } }));
    },
  };
}
