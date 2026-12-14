"use client";

import { useEffect, useRef, useState, type CSSProperties } from "react";
import { celebrationHeading, greetings, type Celebration, type Period, type Person, type Season, type Welcome } from "../lib/welcome";
import { Character, type Action } from "./Character";
import { Landscape } from "./Landscape";
import { CelebrationArt, Fireworks, Quilt, SnowFriend } from "./WelcomeArt";
import styles from "./WelcomeScene.module.css";

type SceneProps = {
  person: Person;
  season: Season;
  period: Period;
  together: boolean;
  events: Celebration[];
  motion: Welcome | null;
  skip: () => void;
  action?: Action;
};

const friends = ["won", "yana"] as const;
const responses: Record<Person, Action[]> = {
  won: ["wag", "tilt", "jump", "wave"],
  yana: ["ears", "shy", "jump", "smile"],
};
const dayPoses: Record<Period, readonly [Action, Action][]> = {
  dawn: [["sleep", "sleep"]],
  morning: [["stretch","rub"], ["look","smile"], ["rub","stretch"], ["play","play"]],
  day: [["play","play"], ["walk","walk"], ["hold","hold"], ["look","jump"]],
  sunset: [["sit","sit"], ["look","sit"], ["sit","look"]],
  night: [["gaze","gaze"], ["hold","hold"], ["gaze","gaze"], ["look","smile"]],
};

function useScenePoses(period: Period, motion: Welcome | null, action?: Action) {
  const [beat, setBeat] = useState(0);
  const [phase, setPhase] = useState(0);
  const [response, setResponse] = useState<{ who: Person; pose: Action } | null>(null);
  const taps = useRef({ won: 0, yana: 0 });
  useEffect(() => {
    setPhase(0);
    setResponse(null);
    setBeat(0);
    const media = window.matchMedia("(prefers-reduced-motion: reduce)");
    if (motion) {
      if (media.matches) {
        setPhase(motion === "arrive" ? 1 : 2);
        return;
      }
      const times = motion === "arrive" ? [760] : [490, 980, 2060];
      const ids = times.map((delay, i) => window.setTimeout(() => setPhase(i+1), delay));
      return () => ids.forEach(id => window.clearTimeout(id));
    }
    if (action || period === "dawn") return;
    let timer: number;
    function update() {
      window.clearInterval(timer);
      if (!document.hidden && !media.matches) {
        timer = window.setInterval(() => setBeat(i => (i + 1) % dayPoses[period].length), 6200);
      }
    }
    update();
    document.addEventListener("visibilitychange", update);
    media.addEventListener("change", update);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", update);
      media.removeEventListener("change", update);
    };
  }, [period, action, motion]);
  useEffect(() => {
    if (!response) return;
    const stop = window.setTimeout(() => setResponse(null), 1350);
    return () => window.clearTimeout(stop);
  }, [response]);
  function touch(who: Person) {
    const choices = responses[who];
    setResponse({ who, pose: choices[taps.current[who]++ % choices.length] });
  }
  return { beat, phase, touch, response };
}

export function WelcomeScene({ person, season, period, events, motion, skip, together, action }: SceneProps) {
  const { beat, phase, touch, response } = useScenePoses(period, motion, action);
  const christmas = events.some(e => e.kind === "christmas");
  const special = events.length > 0;
  const isPairMotion = motion === "meet" || motion === "celebrate";
  const costumes = christmas ? "christmas" : special ? "party" : "normal";
  const base = dayPoses[period][beat] ?? dayPoses[period][0];
  const greeting = person === "won" ? "원석아, 어서 와!" : "야나야, 어서 와!";
  const title = special ? celebrationHeading(events) : motion === "meet" ? "앗, 우리 마주쳤다!" : greeting;
  const subtitle = events.length > 1 ? events.map(e => e.title).join(" · ")
    : together ? "지금 우리 둘 다 여기 있네!" : greetings[period];
  function pose(who: Person, i: number): Action {
    if (isPairMotion) return (["look", "run", "hug", "hold"] as const)[phase];
    if (motion === "arrive") {
      if (who !== person) return phase === 0 ? "look" : "wave";
      if (phase === 0) return who === "won" ? "run" : "jump";
      return who === "won" ? "wag" : "ears";
    }
    if (response?.who === who) return response.pose;
    return action ?? base[i];
  }
  const poses = friends.map(pose);
  const sleeping = poses.every(p => p === "sleep");
  const hug = poses.includes("hug");
  const hold = poses.includes("hold");
  const building = season === "winter" && !special && poses.every(p => p === "play");
  const CSS = { "--spread": hug ? ".275" : hold || sleeping ? ".41" : building ? ".54" : ".466" } as CSSProperties;
  return (
    <div className={styles.scene} style={CSS} data-period={period}
      data-motion={motion ?? "rest"} data-phase={phase} data-together={together}>
      <Landscape season={season} period={period} christmas={christmas} />
      {special && <CelebrationArt events={events} playing={motion === "celebrate"} />}
      <div className={styles.copy} aria-live="polite">
        <h1>{title}</h1>
        <p>{subtitle}</p>
      </div>
      {friends.map((who, i) => (
        <div key={who} className={styles.actor} data-side={who}>
          <div className={styles.path} data-enter={motion === "arrive" && who === person || isPairMotion}>
            <button type="button" className={styles.friend} onClick={() => touch(who)} disabled={!!motion}
              aria-label={who === "won" ? "원석이 강아지와 놀기" : "야나 토끼와 놀기"}>
              <Character person={who} action={poses[i]} season={season} outfit={costumes} />
            </button>
          </div>
        </div>
      ))}
      {sleeping && <Quilt />}
      {building && <SnowFriend />}
      {isPairMotion && <Fireworks festive={motion === "celebrate"} />}
      {motion && (
        <button className={styles.skip} type="button" onClick={skip} aria-label="환영 모션 건너뛰기">
          <span>건너뛰기</span>
        </button>
      )}
    </div>
  );
}
