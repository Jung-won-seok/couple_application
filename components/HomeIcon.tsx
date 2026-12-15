import { memo } from "react";
import { Face } from "./PlaceEntry";
import css from "./HomeSheet.module.css";

// The bottom point of the house is also the SDK marker's geographic anchor.
export const HomeIcon = memo(function HomeIcon({ dog }: { dog: boolean }) {
  return (
    <span className={css.house} data-dog={dog} aria-hidden="true">
      <svg viewBox="0 0 46 48" width="46" height="48" fill="none">
        <path
          d="M6 19L23 6 40 19V36Q40 42 34 42H29L23 48 17 42H12Q6 42 6 36Z"
          fill="white"
          stroke="white"
          strokeLinejoin="round"
          strokeWidth="2"
        />
        <path
          d="M8 19L23 8 38 19V35Q38 40 33 40H28L23 45 18 40H13Q8 40 8 35Z"
          fill="var(--wall)"
          stroke="var(--edge)"
          strokeWidth="1.7"
          strokeLinejoin="round"
        />
        <path
          d="M30 10V5Q30 4 32 4H36Q38 4 38 6V16"
          fill="var(--edge)"
          stroke="white"
          strokeWidth="2"
        />
        <path
          d="M3 17L19 4Q23 1 27 4L43 17C47 21 42 26 38 23L23 12 8 23C4 26-1 21 3 17Z"
          fill="var(--roof)"
          stroke="white"
          strokeWidth="2"
        />
        <path
          d="M19 9Q20 6 23 8Q26 6 27 9Q27 11 23 13Q19 11 19 9"
          fill="#fff"
        />
      </svg>
      <Face dog={dog} />
    </span>
  );
});
