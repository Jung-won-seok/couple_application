"use client";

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
