"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { db } from "../lib/db";
import type { Answer, Space } from "../lib/model";
import type { Card, QuizDraft } from "../lib/quiz";
import { privateIds } from "../lib/quizTopics";

type Packet = {
  mine: boolean;
  ready: boolean;
  cards?: Card[];
  answers?: Answer[];
  invites?: Space["invites"];
  drafts?: Record<string, string>;
};
type Op = "allow" | "withdraw" | "status" | "open" | "resume";
const closed: Packet = { mine: false, ready: false };

// Key the parent by couple and uid. A generation counter rejects late replies
// after a withdrawal, tab switch, network failure or a new member signing in.
export function useQuizAccess(uid: string, revision: number) {
  const [packet, setPacket] = useState<Packet>(closed);
  const [error, setError] = useState(false);
  const [busy, setBusy] = useState(false);
  const [draftError, setDraftError] = useState(false);
  const tick = useRef(0);
  const inside = useRef(false);
  const writing = useRef(false);
  const [restored, restore] = useState<Record<string, QuizDraft>>({});
  const saving = useRef(Promise.resolve());
  const pending = useRef(new Map<string, string>());
  const current = useCallback(
    async () => (await db().auth.getSession()).data.session?.user.id === uid,
    [uid],
  );
  const lock = useCallback(() => {
    tick.current++;
    privateIds.forEach((id) => pending.current.delete(id));
    inside.current = false;
    setPacket((p) => ({ mine: p.mine, ready: false }));
  }, []);
  const load = useCallback(
    async (op: Op) => {
      const change = op === "allow" || op === "withdraw";
      if (writing.current || document.hidden || !navigator.onLine) {
        if (!navigator.onLine) {
          lock();
          setError(true);
        }
        return;
      }
      if (change) {
        writing.current = true;
        setBusy(true);
        lock();
      }
      const stamp = ++tick.current;
      const abort = new AbortController();
      const timer = setTimeout(() => abort.abort(), 6000);
      try {
        if (!(await current()) || stamp !== tick.current) return;
        const { data, error } = await db()
          .rpc("quiz_access", { op })
          .abortSignal(abort.signal);
        if (
          stamp !== tick.current ||
          !(await current()) ||
          stamp !== tick.current
        )
          return;
        if (error || !data) throw new Error("quiz");
        const next = data as Packet;
        if (op === "resume") {
          restore(
            Object.fromEntries(
              Object.entries(next.drafts ?? {}).map(([key, body]) => [
                key,
                { body },
              ]),
            ),
          );
        }
        inside.current =
          op === "open" &&
          next.ready &&
          next.cards?.length === privateIds.length;
        if (!inside.current) setPacket({ mine: next.mine, ready: next.ready });
        else setPacket(next);
        setError(op === "open" && next.ready && !inside.current);
        return inside.current;
      } catch {
        if (stamp === tick.current) {
          lock();
          setError(true);
        }
      } finally {
        clearTimeout(timer);
        if (change) {
          writing.current = false;
          setBusy(false);
        }
      }
    },
    [current, lock],
  );
  const sync = useCallback(
    () => load(inside.current ? "open" : "status"),
    [load],
  );
  useEffect(() => {
    const hide = () => lock();
    const check = () => {
      if (document.hidden || !navigator.onLine) hide();
      else void load("resume");
    };
    check();
    window.addEventListener("pagehide", hide);
    window.addEventListener("pageshow", check);
    window.addEventListener("offline", hide);
    window.addEventListener("online", check);
    document.addEventListener("visibilitychange", check);
    return () => {
      tick.current++;
      window.removeEventListener("pagehide", hide);
      window.removeEventListener("pageshow", check);
      window.removeEventListener("offline", hide);
      window.removeEventListener("online", check);
      document.removeEventListener("visibilitychange", check);
    };
  }, [load, lock]);
  const lastRevision = useRef(revision);
  useEffect(() => {
    if (lastRevision.current !== revision) {
      lastRevision.current = revision;
      void sync();
    }
  }, [revision, sync]);
  useEffect(() => {
    if (!packet.cards && !packet.mine) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    async function poll() {
      if (!document.hidden && navigator.onLine && !writing.current) {
        // Ask for state only. Never fetch 30 private cards on each heartbeat.
        const stamp = tick.current;
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 3500);
        try {
          const { data, error } = await db()
            .rpc("quiz_access", { op: "status" })
            .abortSignal(controller.signal);
          if (!stopped && stamp === tick.current) {
            if (error || !data) throw new Error();
            if (!data.ready || !inside.current)
              setPacket({ mine: data.mine, ready: data.ready });
            if (!data.ready) inside.current = false;
            setError(false);
          }
        } catch {
          if (!stopped && stamp === tick.current) {
            lock();
            setError(true);
          }
        } finally {
          clearTimeout(timeout);
        }
      }
      if (!stopped) timer = setTimeout(poll, inside.current ? 2500 : 12000);
    }
    timer = setTimeout(poll, inside.current ? 2500 : 12000);
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [!!packet.cards, packet.mine, lock]);
  const save = useCallback(
    (target: string, entry: string) => {
      // While a request is in flight keep only the newest edit per question.
      if (pending.current.has(target)) {
        pending.current.set(target, entry);
        return;
      }
      pending.current.set(target, entry);
      saving.current = saving.current
        .then(async () => {
          const latest = pending.current.get(target);
          pending.current.delete(target);
          if (latest === undefined || !(await current())) return;
          const { error } = await db().rpc("quiz_access", {
            op: "draft",
            target,
            entry: latest,
          });
          setDraftError(!!error);
        })
        .catch(() => setDraftError(true));
    },
    [current],
  );
  return { packet, restored, load, lock, sync, error, busy, save, draftError };
}
