"use client";

import { useEffect, useRef, useState } from "react";
import { db } from "../lib/db";
import { celebrations, chooseWelcome, durations, koreaClock, type Welcome } from "../lib/welcome";
import type { Space } from "../lib/model";
import { usePresence } from "./usePresence";

// Storage can be unavailable in a private browsing session.
const memory = new Map<string, number>();
function elapsed(key: string) {
  let last = memory.get(key) ?? 0;
  try {
    last = Math.max(last, Number(localStorage.getItem(key)) || 0);
  } catch {}
  return Date.now() - last;
}
function mark(key: string) {
  const now = Date.now();
  memory.set(key, now);
  try {
    localStorage.setItem(key, String(now));
  } catch {}
}

export function useWelcome(
  uid: string | null | undefined,
  space: Space | null | undefined,
  atHome: boolean,
) {
  const [reduced, setReduced] = useState(false);
  useEffect(() => {
    const query = matchMedia("(prefers-reduced-motion: reduce)");
    const change = () => {
      setReduced(query.matches);
      if (query.matches) setMotion(null);
    };
    change();
    query.addEventListener("change", change);
    return () => query.removeEventListener("change", change);
  }, []);
  const [clock, setClock] = useState(koreaClock);
  const [visit, setVisit] = useState(0);
  const [visible, setVisible] = useState(true);
  const [motion, setMotion] = useState<Welcome | null>(null);
  const played = useRef("");
  const greetedPartner = useRef(false);
  const me = space?.members.find((member) => member.user_id === uid);
  const partner = space?.members.find((member) => member.user_id !== uid);
  const together = usePresence(me?.user_id, partner?.user_id);
  const events = space ? celebrations(space.couple.start_day, space.members, clock.today) : [];
  const special = events.length > 0;
  const meeting = !special && together;
  const ready = Boolean(me && atHome && visible);

  useEffect(() => {
    let timer: number;
    function tick() {
      window.clearTimeout(timer);
      const active = !document.hidden;
      setVisible(active);
      if (!active) return;
      const next = koreaClock();
      setClock(next);
      // All time-of-day boundaries in Korea are on the hour.
      timer = window.setTimeout(tick, 3600000 - (Date.now() % 3600000) + 30);
    }
    function resume() {
      tick();
      if (!document.hidden) setVisit((n) => n + 1);
    }
    tick();
    document.addEventListener("visibilitychange", resume);
    window.addEventListener("pageshow", resume);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", resume);
      window.removeEventListener("pageshow", resume);
    };
  }, []);

  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      setMotion(null);
      return;
    }
    if (!meeting) {
      greetedPartner.current = false;
      setMotion((current) => (current === "meet" ? null : current));
    }
    if (!uid || !ready) {
      setMotion(null);
      if (!uid) played.current = "";
      return;
    }
    const session = [uid, clock.today, visit, special].join(":");
    const soloKey = "saitnal:welcome:" + uid;
    const meetingKey = "saitnal:meeting:" + uid;
    let active = true;
    async function start() {
      if (document.hidden || !active) return;
      const returning = played.current !== session;
      // Staying online for longer than the cooldown is still one encounter.
      if (meeting && greetedPartner.current) return;
      const mode = chooseWelcome(
        special,
        meeting,
        returning,
        elapsed(soloKey),
        elapsed(meetingKey),
      );
      if (mode === "celebrate") {
        if (!returning) return;
        const { data, error } = await db().rpc("claim_saitnal_event");
        if (!active || document.hidden || error) return;
        played.current = session;
        if (data === true) setMotion("celebrate");
        return;
      }
      played.current = session;
      greetedPartner.current = meeting;
      if (mode) {
        mark(mode === "meet" ? meetingKey : soloKey);
        setMotion(mode);
      }
    }
    // Give the initial presence sync a chance to merge two arrivals.
    const timer = window.setTimeout(() => void start(), special || meeting ? 0 : 450);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [uid, ready, clock.today, visit, special, meeting]);

  useEffect(() => {
    if (!motion) return;
    const finish = () => setMotion(null);
    const timer = window.setTimeout(finish, durations[motion]);
    document.addEventListener("click", finish);
    return () => {
      document.removeEventListener("click", finish);
      window.clearTimeout(timer);
    };
  }, [motion]);

  return {
    ...clock,
    person: me?.slot === 2 ? ("yana" as const) : ("won" as const),
    events,
    together,
    motion: reduced ? null : motion,
    skip: () => setMotion(null),
  };
}
