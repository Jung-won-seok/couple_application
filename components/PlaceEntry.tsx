"use client";
import { Icon } from "./ui";
import { useRoom } from "./room";
import css from "./Places.module.css";

// Small static versions of the two mascots. No animation or third-party
// image requests for markers, even when many places are visible.
export function Face({ dog }: { dog: boolean }) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 36 36"
      width="30"
      height="30"
      fill="#523d46"
    >
      {dog ? (
        <>
          <path
            d="M9 10C5 8 1 16 1 22Q2 29 9 25L27 25Q34 29 35 22C35 16 31 8 27 10"
            fill="#d78b52"
          />
          <rect x="6" y="8" width="24" height="22" rx="10" fill="#ffe4ad" />
          <ellipse cx="18" cy="23" rx="6" ry="5" fill="#fff6dd" />
        </>
      ) : (
        <>
          <path d="M9 15C4 -2 15 -4 16 13H20C21 -4 32 -2 27 15" fill="white" />
          <path
            d="M12 13L11 6M24 13L25 6"
            stroke="#ffc8d6"
            strokeWidth="3"
            strokeLinecap="round"
          />
          <rect x="5" y="11" width="26" height="20" rx="10" fill="#fffbfa" />
          <path d="M23 12L29 8V16L23 12L19 15V9Z" fill="#bd78ee" />
        </>
      )}
      <circle cx="13" cy="19" r="1.65" />
      <circle cx="23" cy="19" r="1.65" />
      <path d="M16 21Q18 20 20 21Q18 25 16 21" />
      <path
        d="M15 24Q16 26 18 24Q20 26 21 24"
        stroke="#523d46"
        fill="none"
        strokeLinecap="round"
      />
      <ellipse cx="10" cy="23" rx="2.5" ry="1.6" fill="#ffa5a2" />
      <ellipse cx="26" cy="23" rx="2.5" ry="1.6" fill="#ffa5a2" />
    </svg>
  );
}

export function PlaceEntry({ show }: { show: () => void }) {
  const count = useRoom().space.places.length;
  return (
    <button className={css.entry} onClick={show} aria-label="맛집 지도">
      <span>
        <strong>
          맛집 지도 <Icon name="right" size={17} />
        </strong>
        <small>
          {count
            ? "우리가 저장한 " + count + "곳"
            : "같이 가고 싶은 곳을 모아 봐요"}
        </small>
      </span>
      <span className={css.route} aria-hidden="true">
        <svg viewBox="0 0 128 76" fill="none">
          <path
            d="M9 58 18 24 49 14 81 24 117 11 122 53 85 66 52 55Z"
            fill="#fff"
            stroke="white"
            strokeWidth="4"
            strokeLinejoin="round"
          />
          <path d="M9 58 18 24 49 14 52 55Z" fill="#c6e3ff" />
          <path d="m49 14 32 10 4 42-33-11Z" fill="#d5f0ea" />
          <path d="m81 24 36-13 5 42-37 13Z" fill="#d7d0fa" />
          <path
            d="m13 41 36-13 36 17 36-12M60 58l14-37M96 63l-8-42"
            stroke="white"
            strokeWidth="4"
          />
          <path
            d="M31 48Q52 36 67 49T99 35"
            stroke="#7467bc"
            strokeWidth="2.6"
            strokeLinecap="round"
            strokeDasharray="1 5"
          />
        </svg>
        <span>
          <Face dog />
        </span>
        <span>
          <Face dog={false} />
        </span>
      </span>
    </button>
  );
}
