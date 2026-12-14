"use client";

import { memo, useEffect, useId, useState } from "react";
import styles from "./Landscape.module.css";

type Season = "spring" | "summer" | "autumn" | "winter";
type Period = "dawn" | "morning" | "day" | "sunset" | "night";
type LandscapeProps = {
  season: Season;
  period: Period;
  christmas?: boolean;
};

// Stretch the distant ridges and ground. The closer illustrations use separate
// viewports so their proportions stay intact on a tall phone or a wide screen.
const canvas = { viewBox: "0 0 540 400", preserveAspectRatio: "none" };

function Sky({ period }: Pick<LandscapeProps, "period">) {
  const id = useId();
  const dark = period === "night" || period === "dawn";
  return (
    <>
      <svg className={styles.fill} {...canvas}>
        <defs>
          <linearGradient id={id + "-cloud"} x2="0" y2="1">
            <stop stopColor="var(--cloud)" />
            <stop offset="1" stopColor="var(--cloud)" stopOpacity=".14" />
          </linearGradient>
          <path
            id={id + "-puff"}
            fill={`url(#${id}-cloud)`}
            d="M0 0q0-10 19-10 3-17 22-12C43-48 89-52 94-23q23-11 30 9 18-3 23 8 17 0 23 6Z"
          />
        </defs>
        {dark && (
          <>
            <g fill="#fff9e1">
              {Array.from({ length: 63 }, (_, index) => {
                const x = (index * 163 + 17) % 540;
                const y = (index * index * 13 + index * 73 + 19) % 225;
                if (y < 114 && x > 75 && x < 465) return null;
                return (
                  <circle
                    key={index}
                    cx={x}
                    cy={y}
                    r={0.65 + (index % 4) * 0.34}
                    opacity={0.4 + (index % 5) * 0.12}
                  />
                );
              })}
              {[
                [40, 70],
                [113, 126],
                [225, 151],
                [365, 119],
                [391, 173],
                [497, 44],
                [511, 112],
              ].map(([x, y], index) => (
                <g key={x} transform={`translate(${x} ${y})`}>
                  <path
                    d="M0-7Q1-1 5 0Q1 1 0 7Q-1 1-5 0Q-1-1 0-7"
                    className={styles.shimmer}
                    style={{ animationDelay: `${index * -0.67}s` }}
                  />
                </g>
              ))}
            </g>
            {period === "dawn" && (
              <path className={styles.meteor} fill="#fff2db" d="M366 55L257 115Q250 121 260 119Z" />
            )}
          </>
        )}
        <g className={styles.clouds}>
          <use href={`#${id}-puff`} transform="translate(-59 136) scale(1.18 .84)" />
          <use href={`#${id}-puff`} transform="translate(83 154) scale(.52 .33)" />
          <use href={`#${id}-puff`} transform="translate(448 93) scale(.9 .56)" />
          <use href={`#${id}-puff`} transform="translate(319 197) scale(1.7 1.1)" />
        </g>
        <g fill="var(--cloud)" opacity=".48">
          <path d="M396 107Q435 103 500 107Q430 110 396 107M3 149Q65 145 103 149Q97 151 3 149" />
          <path d="M68 163q37-2 49 0-30 2-49 0M231 196q65-5 110 0-75 3-110 0" />
        </g>
      </svg>
      <svg viewBox="0 0 64 64" className={styles.orb}>
        {dark ? (
          <path d="M38 4A28.5 28.5 0 1 0 59 43A27 27 0 0 1 38 4" fill="#fff3cb" />
        ) : (
          <>
            <circle cx="32" cy="32" r="31" fill="#ffeda2" opacity=".54" />
            <circle cx="32" cy="32" r="26" fill="#fffada" />
          </>
        )}
      </svg>
    </>
  );
}

function Ridges({ season }: Pick<LandscapeProps, "season">) {
  const id = useId();
  return (
    <svg className={styles.fill} {...canvas}>
      <defs>
        <linearGradient id={id + "-mountains"} x2="0" y2="1">
          <stop stopColor="var(--ridge)" />
          <stop offset="1" stopColor="var(--haze)" />
        </linearGradient>
        <path
          id={id + "-firs"}
          d="M0 0l8-16 3 4 5-15 5 12 5-19 10 25 4-10 4 9 9-19 8 17 6-11 8 23z"
        />
      </defs>
      <path
        d="M0 196Q47 174 115 204C167 226 166 177 226 194S278 217 332 191Q366 173 417 191T540 184V350H0Z"
        fill={`url(#${id}-mountains)`}
        opacity=".66"
      />
      <path
        d="M0 181C76 160 93 226 181 214S256 205 310 217C385 235 456 161 540 190V341H0Z"
        fill="var(--ridge)"
        opacity=".64"
      />
      {season !== "summer" && (
        <g fill="var(--far)">
          <path d="M0 218Q55 202 123 224C271 251 334 207 431 229S489 217 540 204V335H0Z" />
          {[
            [-13, 222, 1.4],
            [86, 227, 1],
            [159, 235, 0.64],
            [263, 231, 0.57],
            [331, 227, 0.76],
            [449, 245, 1.55],
          ].map(([x, y, scale]) => (
            <use key={x} href={`#${id}-firs`} transform={`translate(${x} ${y}) scale(${scale})`} />
          ))}
        </g>
      )}
      <path d="M0 221Q65 201 145 249T357 251Q460 208 540 246V368H0Z" fill="var(--near)" />
      <path d="M0 263Q52 234 147 259T309 271Q470 220 540 254V350H0Z" fill="var(--meadow)" />
    </svg>
  );
}

function Sea() {
  const id = useId();
  return (
    <svg className={styles.fill} {...canvas}>
      <defs>
        <linearGradient id={id + "-sea"} x2="0" y2="1">
          <stop stopColor="#5f9dd2" />
          <stop offset=".3" stopColor="#6ec4dc" />
          <stop offset=".85" stopColor="#a6f3e3" />
          <stop offset="1" stopColor="#d7fef6" />
        </linearGradient>
      </defs>
      <path fill={`url(#${id}-sea)`} d="M0 211H540V338H0Z" />
      <path d="M0 211H540" stroke="#fff9ed" opacity=".75" strokeWidth="2" />
      <g fill="#fff6d6" className={styles.swell}>
        <path d="M390 214l77-1-43 5 47 3-57 5 34 2-13 3-70-2 49-5-20-4 24-2zM382 240l49-4 45 3-24 4-20-2-32 5zM416 257l34-6 26 5-7 3-42-2-12 4z" />
        <path d="M16 236l37-2 53 4-49-1-24 3zM86 255l43-4-20 5zM204 227l38-1 60 3-82 1zM456 272l33-3 47 3-36 1-16 4z" />
      </g>
      <g className={styles.boat}>
        <path d="M81 177v39" stroke="#725a78" strokeWidth="2" />
        <path d="M78 183v26H61Z" fill="#fff8ea" />
        <path d="M84 177l17 32H84Z" fill="#ff997b" />
        <path d="M57 212h48l-8 9H67Z" fill="#fcf9ef" />
        <path d="M66 220h32" stroke="#7175a2" strokeWidth="3" />
      </g>
      <g
        className={styles.gulls}
        stroke="var(--far)"
        strokeLinecap="round"
        strokeWidth="2.6"
        fill="none"
      >
        <path d="M107 143q10-1 14 6 2-8 13-10M149 164q8-2 12 5 3-7 10-6M126 174q7 0 9 5 2-5 7-7" />
      </g>
      <path
        className={styles.wave}
        d="M-40 269Q12 251 70 278T244 281T395 275T573 280V330H-40Z"
        fill="#c9fff0"
        stroke="#fffef3"
        strokeWidth="3"
      />
      <path
        d="M0 291Q23 273 78 289T262 295T432 284Q490 268 540 298V347H0Z"
        fill="#f4dcbb"
        stroke="#fffdf6"
        strokeWidth="6"
      />
    </svg>
  );
}

function FloweringTree({ autumn, distant = false }: { autumn: boolean; distant?: boolean }) {
  const id = useId();
  const buds = autumn
    ? distant
      ? ["#ffbf83", "#fd8f59", "#bf5151"]
      : ["#ffdc74", "#ffac56", "#dc7145"]
    : ["#fff0f3", "#ffbfd5", "#dc88ad"];
  return (
    <svg
      className={distant ? styles.farTree : styles.tree}
      viewBox="0 0 180 232"
      preserveAspectRatio="xMinYMax meet"
    >
      <defs>
        <linearGradient id={id + "-buds"} x1=".35" x2=".57" y2="1">
          <stop stopColor={buds[0]} />
          <stop offset=".45" stopColor={buds[1]} />
          <stop offset="1" stopColor={buds[2]} />
        </linearGradient>
        <g id={id + "-cluster"}>
          <path
            d="M-44-4Q-47-19-32-18Q-29-35-11-28Q3-46 18-29Q35-31 33-17Q50-16 47-2Q55 10 39 16Q39 29 21 25Q14 35 3 30Q-10 41-25 24Q-48 27-44 10Q-55 6-44-4"
            fill={`url(#${id}-buds)`}
          />
          <path
            d="M-40-8Q-43-19-29-15Q-27-31-11-24Q1-39 15-26Q30-28 28-13L16-17Q9-12-4-15Q-11-8-21-12L-34-4Z"
            fill="#fffae1"
            opacity=".5"
          />
          <path
            d="M-32 16q9-6 15 0 7-6 15-3 9-6 16-1 9-5 18-5"
            fill="none"
            stroke={autumn ? "#dc723e" : "#e588ae"}
            strokeWidth="4"
            strokeLinecap="round"
            opacity=".53"
          />
          <g fill={autumn ? "#ffe6a1" : "#fff5fa"}>
            <circle cx="28" cy="-6" r="2.4" />
            <circle cx="-33" cy="4" r="2.6" />
            <path d="M-8-5q-7-8-9-1-8 2-2 6-1 7 6 3 7 3 6-2 6-6-1-6M12 2q-5-6-8-2-4 5 0 8 8 4 9-1l4-4Z" />
          </g>
          <circle cx="-13" cy="-2" r="2" fill="#ffbf73" />
          <circle cx="9" cy="4" r="1.7" fill="#ffbf73" />
        </g>
      </defs>
      <g fill="none" strokeLinecap="round" strokeLinejoin="round">
        <path
          stroke="#8a5861"
          strokeWidth="16"
          d="M43 233Q67 194 53 143T60 56M55 141L27 104L12 64"
        />
        <path
          stroke="#9f6365"
          strokeWidth="9"
          d="M57 173Q67 143 90 124T136 100M88 127V84M59 140L83 57M25 108L0 96M61 188Q37 163 0 150"
        />
        <path
          stroke="#c78d79"
          strokeWidth="3"
          d="M46 212Q62 194 50 136M57 130Q57 112 65 91M65 156L83 134"
        />
      </g>
      <g className={styles.rustle}>
        {[
          [86, 82, 1.13],
          [29, 90, 1.08],
          [133, 84, 0.87],
          [98, 56, 1],
          [7, 51, 1.18],
          [60, 39, 1.08],
          [15, 134, 0.86],
        ].map(([x, y, size]) => (
          <use key={x} href={`#${id}-cluster`} transform={`translate(${x} ${y}) scale(${size})`} />
        ))}
        <path
          d="M115 115q16-10 20-2-11 13-20 2M35 67q-16-18-22-10 4 14 22 10M54 111q8-14 17-9-2 13-17 9M83 78q14 9 20 2-10-12-20-2"
          fill={autumn ? "#d7633a" : "#a4bc83"}
        />
      </g>
    </svg>
  );
}

function Pines({ christmas }: { christmas: boolean }) {
  const id = useId();
  return (
    <svg className={styles.pines} viewBox="0 0 180 230" preserveAspectRatio="xMinYMax meet">
      <defs>
        <linearGradient id={id + "-needles"} x1="0" x2=".8" y2="1">
          <stop stopColor="#639da6" />
          <stop offset="1" stopColor="#315377" />
        </linearGradient>
        <g id={id + "-branch"}>
          <path
            d="M-58 5Q-27-27 0-73Q28-25 58 5Q48 14 34 10Q24 20 10 15Q-5 24-18 14Q-41 18-58 5"
            fill={`url(#${id}-needles)`}
          />
          <path
            d="M-57 1Q-31-24-21-48L0-68L24-45Q30-25 58 1Q57 7 44 4Q35 12 22 5Q9 13 1 7Q-14 16-27 5Q-45 10-57 1"
            fill="#b9ccec"
          />
          <path
            d="M-55-1Q-24-38-14-63Q-1-81 10-70Q27-35 56-2Q42-5 33 1Q22-8 8 0Q-4-5-24-1Q-38-8-55-1"
            fill="#f3f6ff"
          />
        </g>
        <g id={id + "-tree"}>
          <path d="M-7 0L-4-40H6L7 0Z" fill="#795d78" />
          <use href={`#${id}-branch`} y="-36" />
          <use href={`#${id}-branch`} transform="translate(0 -69) scale(.83)" />
          <use href={`#${id}-branch`} transform="translate(0 -98) scale(.63)" />
          <use href={`#${id}-branch`} transform="translate(0 -124) scale(.48 .64)" />
        </g>
      </defs>
      <use href={`#${id}-tree`} transform="translate(128 203) scale(.47)" opacity=".76" />
      <use href={`#${id}-tree`} transform="translate(20 202) scale(.72)" opacity=".9" />
      <use href={`#${id}-tree`} transform="translate(77 219)" />
      {christmas && (
        <g>
          <path
            d="M77 22l6 12 14 2-10 10 2 14-12-7-13 7 2-14-10-10 14-2z"
            stroke="#fff5d2"
            strokeWidth="3"
            fill="#ffce5e"
          />
          <path
            d="M55 94Q78 113 100 94M48 122Q66 147 110 125M33 151Q79 182 120 149M26 183Q77 209 129 183"
            fill="none"
            stroke="#ffd787"
            strokeWidth="3"
          />
          <g className={styles.twinkle}>
            {[
              [57, 96],
              [78, 101],
              [96, 98],
              [55, 130],
              [87, 135],
              [114, 129],
              [43, 156],
              [68, 164],
              [97, 162],
              [122, 152],
              [28, 186],
              [56, 196],
              [95, 198],
              [119, 190],
            ].map(([x, y], i) => (
              <circle
                key={x}
                cx={x}
                cy={y}
                r={i % 2 ? 4.3 : 5.5}
                fill={i % 3 ? "#ff6b7b" : "#fff3a4"}
                stroke="white"
                strokeWidth="1.6"
              />
            ))}
          </g>
        </g>
      )}
      <use href={`#${id}-tree`} transform="translate(2 233) scale(.51)" />
    </svg>
  );
}

function Cabin() {
  return (
    <svg className={styles.cabin} viewBox="0 0 176 172" preserveAspectRatio="xMaxYMax meet">
      <g fill="#8b7599" strokeLinejoin="round">
        <path d="M130 91V38H118V72Z" />
        <path
          className={styles.smoke}
          d="M124 27C142 9 107 17 128-5"
          fill="none"
          stroke="#fff6fa"
          strokeLinecap="round"
          strokeWidth="8"
        />
        <path d="M21 88L69 42L117 86V149H21Z" fill="#c88b80" />
        <path d="M110 86H162V149H110Z" fill="#946579" />
        <path d="M34 139V108C34 88 58 88 58 108V139" fill="#724f71" />
        <path d="M32 141V107C32 86 60 86 60 107V141" fill="none" stroke="#f7c395" strokeWidth="3" />
        <circle cx="52" cy="120" r="2.2" fill="#fff1c0" />
        <g stroke="#7d5062" strokeWidth="4" fill="#ffde84">
          <circle cx="68" cy="78" r="10" />
          <rect x="74" y="99" width="25" height="27" rx="3" />
          <rect x="127" y="99" width="22" height="26" rx="3" />
        </g>
        <path
          d="M68 69V87M60 78H76M86 99V126M75 112H98M138 99V125M127 112H148"
          fill="none"
          stroke="#ac6756"
          strokeWidth="2.3"
        />
        <path d="M113 92L67 44H116L169 92Z" fill="#7e5880" />
        <path
          d="M12 94L67 42L118 94"
          stroke="#875976"
          fill="none"
          strokeWidth="10"
          strokeLinecap="round"
        />
        <path
          d="M10 89L60 37Q67 32 82 34H113Q122 34 131 45L174 86Q175 94 166 94L156 90Q145 101 135 91Q126 99 111 92L67 49L17 97Q8 99 10 89"
          fill="#dbe5ff"
        />
        <path
          d="M8 88Q9 80 60 34Q67 30 82 31H113Q122 31 131 40L172 81Q162 79 155 83Q144 79 131 83H113L70 43L19 89Q7 94 8 88M115 35Q114 27 123 27Q137 26 135 34V39H115Z"
          fill="#f7f7ff"
        />
        <path
          d="M0 149Q15 135 32 140Q54 133 67 141Q91 135 111 139Q120 132 145 137Q166 129 176 134V172H0Z"
          fill="var(--meadow)"
        />
      </g>
    </svg>
  );
}

function Snowman() {
  return (
    <svg className={styles.snowman} viewBox="0 0 103 119" preserveAspectRatio="xMidYMax meet">
      <ellipse cx="49" cy="111" rx="46" ry="6" fill="#8496c9" opacity=".43" />
      <path
        d="M16 64L3 59M34 84L12 60L10 50M73 82L95 61V51M90 67L101 61"
        fill="none"
        stroke="#956575"
        strokeWidth="4"
        strokeLinecap="round"
      />
      <circle cx="53" cy="80" r="33" fill="#d5e2fa" />
      <ellipse cx="57" cy="76" rx="28" ry="30" fill="#fffaf6" />
      <circle cx="53" cy="40" r="26" fill="#e5ebff" />
      <circle cx="56" cy="38" r="23" fill="#fffdf6" />
      <path d="M32 24Q45-6 71 11L81 23" fill="#dd685a" />
      <circle cx="44" cy="10" r="9" fill="#fffaf4" />
      <path
        d="M30 26Q54 18 78 25M30 58Q57 68 76 57M38 64Q34 81 22 86"
        fill="none"
        stroke="#df6669"
        strokeWidth="10"
        strokeLinecap="round"
      />
      <path d="M35 73l-8-5M32 79l-8-4" fill="none" stroke="#fff3c6" strokeWidth="3" />
      <g fill="#6e5260">
        <circle cx="49" cy="38" r="2.6" />
        <circle cx="69" cy="38" r="2.6" />
        <circle cx="59" cy="75" r="3.1" />
        <circle cx="59" cy="89" r="3.1" />
      </g>
      <path d="M58 40L76 44L58 47Z" fill="#f28a4e" />
      <ellipse cx="39" cy="44" rx="5.5" ry="3.3" fill="#ffc0b9" />
    </svg>
  );
}

function Bank({ season }: Pick<LandscapeProps, "season">) {
  const id = useId();
  const grass = season === "spring" || season === "autumn";
  return (
    <svg className={styles.fill} {...canvas}>
      <defs>
        <linearGradient id={id + "-earth"} x1=".5" x2=".5" y2="1">
          <stop stopColor="var(--lit)" />
          <stop offset=".66" stopColor="var(--bank)" />
          <stop offset="1" stopColor="var(--shade)" />
        </linearGradient>
        {grass && (
          <g id={id + "-sprig"}>
            <path
              fill="var(--fern)"
              d="M0 0q-1-10-11-15 10 0 11 7-1-7 4-16 3 8 0 15 5-7 13-6Q7-7 5-2Z"
            />
            <path d="M-2-2q1-14-5-26" fill="none" stroke="var(--fern)" strokeWidth="2" />
            <path d="M-13-29q-1-9 6-3 7-8 6 0 10 2 1 7-2 8-7 1-8 6-7-1-7-5 1-4" fill="#fffae6" />
            <circle cx="-8" cy="-28" r="3" fill="#ffb746" />
          </g>
        )}
      </defs>
      <path
        d="M0 292Q37 273 102 294T282 296Q347 285 402 297T540 285V400H0Z"
        fill={`url(#${id}-earth)`}
      />
      <path
        d="M0 343Q44 332 87 348Q149 367 231 370Q281 377 382 362Q472 335 540 347V400H0Z"
        fill="var(--shade)"
        opacity=".38"
      />
      <path
        d="M0 367Q46 356 118 376T298 384Q430 357 540 376V400H0Z"
        fill="var(--lit)"
        opacity=".42"
      />
      <g fill="var(--lit)">
        <path d="M83 329Q116 316 156 325Q116 324 83 329M400 316Q441 301 474 314Q449 309 400 316M320 373Q410 347 431 360Q384 360 320 373" />
      </g>
      {grass && (
        <g className={styles.grass}>
          {[
            [9, 353, 1.1],
            [30, 336, 0.62],
            [46, 374, 0.9],
            [81, 381, 0.65],
            [122, 369, 0.49],
            [438, 378, 0.57],
            [476, 358, 0.87],
            [502, 344, 0.53],
            [534, 368, 1.13],
          ].map(([x, y, size]) => (
            <use key={x} href={`#${id}-sprig`} transform={`translate(${x} ${y}) scale(${size})`} />
          ))}
        </g>
      )}
      {season === "summer" && (
        <g fill="#ff9684" stroke="#fff5e4" strokeWidth="2" strokeLinejoin="round">
          <path d="M40 339L50 350 64 347 54 359 60 370 45 365 32 372 37 357 28 347 42 349Z" />
          <path d="M474 368Q452 361 456 354Q456 349 464 348Q466 341 475 344Q484 339 487 347Q501 348 495 357L482 368Z" />
          <path d="M478 364L465 350M480 365L476 347M483 364L487 349" fill="none" />
        </g>
      )}
      {season === "winter" && (
        <g fill="#fff" opacity=".96">
          <path d="M406 337q6 0 7-9 1 9 7 9-6 1-7 10-1-9-7-10M78 358q7-1 8-12 2 11 8 12-6 1-8 10-1-9-8-10M464 313q5-1 6-8 1 7 6 8-5 1-6 6-1-5-6-6" />
        </g>
      )}
      <path
        stroke="var(--shade)"
        d="M94 328l7 2m8-9 8 1m5 13 8 2m20 24 9 1m74-1 5 1m12 17 7-1m87-20 11-1m41-31 7-3m5 11 9-1m1-12 9-2m7 14 6-1"
        strokeLinecap="round"
        strokeWidth="3.6"
        opacity=".68"
      />
    </svg>
  );
}

function Sprigs({ season }: Pick<LandscapeProps, "season">) {
  const id = useId();
  const winter = season === "winter";
  const autumn = season === "autumn";
  const main = autumn ? "#ba5e4a" : winter ? "#527e9f" : "#69a794";
  const edge = autumn ? "#ef9b4c" : winter ? "#77a8b4" : "#89c197";
  return (
    <svg className={styles.fill} {...canvas}>
      <defs>
        <g id={id + "-sprig"}>
          <g fill={main}>
            <path d="M0 0Q-4-55 29-65Q35-30 0 0M7-2Q22-44 59-38Q52-13 7-2" />
            <path d="M0 0Q0-60-35-58Q-29-12 0 0M7-2Q-18-45-49-32Q-37-8 7-2" />
          </g>
          <path
            d="M0 0Q-12-46 5-74Q24-53 0 0M12 0Q30-32 78-18Q63 2 12 0M7-6Q-28-23-60-11Q-39 8 7-6"
            fill={edge}
          />
          <path
            d="M40-12L2-2L5-51M17-44L1-5M-21-32L3-2L41-31M0-4L-37-13"
            stroke="#ffe5b9"
            strokeWidth="2.2"
            strokeLinecap="round"
            fill="none"
            opacity=".68"
          />
          {winter ? (
            <g>
              <path
                d="M-20-29Q-6-43 12-39Q37-48 42-35Q35-32 26-32Q19-26 13-30Q3-26-7-29Q-14-25-20-29"
                fill="#f8f5ff"
              />
              <circle cx="7" cy="-26" r="8" fill="#c4495d" />
              <circle cx="-3" cy="-21" r="7" fill="#f38678" />
              <circle cx="13" cy="-17" r="7.5" fill="#ed626c" />
              <path
                d="M5-30h1M-7-23h1M12-20h1"
                stroke="#ffe4d8"
                strokeLinecap="round"
                strokeWidth="3"
              />
            </g>
          ) : (
            <g>
              <path
                d="M13-18Q-11-9-12-29Q-22-48 0-48Q15-62 23-46Q44-45 33-27Q33-11 13-18"
                fill={autumn ? "#fbd06d" : "#fff3ef"}
              />
              <path
                d="M1-32L11-35L3-46M16-28L12-34L24-36"
                stroke={autumn ? "#eb9965" : "#ffc1cf"}
                strokeLinecap="round"
                strokeWidth="4"
                fill="none"
              />
              <circle cx="12" cy="-34" r="7" fill={autumn ? "#a05c51" : "#f7b863"} />
            </g>
          )}
        </g>
      </defs>
      <use href={`#${id}-sprig`} transform="translate(533 413) rotate(-29)" />
      <use href={`#${id}-sprig`} transform="translate(488 407) scale(.42) rotate(-19)" />
      <use href={`#${id}-sprig`} transform="translate(8 409) scale(.74) rotate(9)" />
    </svg>
  );
}

function Bench() {
  return (
    <svg className={styles.fill} {...canvas}>
      <ellipse cx="270" cy="353" rx="148" ry="8" fill="#885579" opacity=".21" />
      <g fill="#76546a" stroke="#6a5268" strokeWidth="3">
        <rect x="155" y="243" width="12" height="111" rx="4" />
        <rect x="373" y="243" width="12" height="111" rx="4" />
      </g>
      {[248, 275].map((y) => (
        <g key={y} transform={`translate(0 ${y})`}>
          <rect x="130" width="280" height="22" rx="5" fill="#b67567" />
          <rect x="130" width="280" height="18" rx="5" fill="#e29c73" />
          <circle cx="161" cy="9" r="2.5" fill="#8b5e5f" />
          <circle cx="379" cy="9" r="2.5" fill="#8b5e5f" />
        </g>
      ))}
      <rect x="124" y="311" width="292" height="17" rx="6" fill="#ae6a62" />
      <rect x="124" y="308" width="292" height="9" rx="4" fill="#fac18a" />
    </svg>
  );
}

function Weather({ season, period, christmas }: LandscapeProps) {
  const snow = season === "winter" || christmas;
  const petals = season === "spring" && !christmas;
  const leaves = season === "autumn" && !christmas;
  return (
    <svg className={`${styles.fill} ${styles.particles}`} {...canvas}>
      {petals && (
        <g className={styles.butterfly}>
          <path
            d="M0 0C-25-2-15-24 0-6C15-24 25-2 0 0"
            fill="#fff3ad"
            stroke="#d39853"
            strokeWidth="1.8"
          />
          <path d="M0 1C-13 11-16-9 0-5C16-9 13 11 0 1" fill="#ffc977" />
          <path d="M0 0V-9" stroke="#805978" strokeWidth="3" strokeLinecap="round" />
        </g>
      )}
      {period === "night" && (
        <g fill="#ffef98">
          {[
            [91, 236],
            [145, 178],
            [381, 221],
            [431, 261],
            [47, 315],
            [483, 320],
          ].map(([x, y], i) => (
            <g key={x} className={styles.firefly} style={{ animationDelay: `${i * -1.67}s` }}>
              <circle cx={x} cy={y} r="9" opacity=".16" />
              <circle cx={x} cy={y} r="2.6" />
            </g>
          ))}
        </g>
      )}
      {(snow || petals || leaves) &&
        Array.from({ length: snow ? 24 : 10 }, (_, i) => {
          const x = (i * 217 + 21) % 540;
          const scale = 0.6 + (i % 5) * 0.19;
          const y = (i * 113 + 69) % 357;
          return (
            <g key={i} transform={`translate(${x} ${y})`}>
              <g
                className={styles.fall}
                style={
                  {
                    animationDelay: `${-i * 1.21}s`,
                    animationDuration: `${6 + (i % 5)}s`,
                    "--start": `${-16 - y}px`,
                    "--end": `${367 - y}px`,
                  } as React.CSSProperties
                }
              >
                {snow ? (
                  <circle r={scale * 2.24} fill="#fff" />
                ) : (
                  <path
                    transform={`rotate(${i * 41}) scale(${scale})`}
                    fill={petals ? "#ffb5d0" : i % 2 ? "#ee9640" : "#bf6647"}
                    stroke={petals ? "#fff1fa" : "#ffdf9d"}
                    strokeWidth="1"
                    d={petals ? "M0 5Q-7-1-3-6L0-4L3-6Q8-2 0 5" : "M0 8Q-13 0 0-9Q9-1 0 8"}
                  />
                )}
              </g>
            </g>
          );
        })}
    </svg>
  );
}

const Scene = memo(function Scene({ season, period, christmas }: LandscapeProps) {
  return (
    <div className={styles.scene} data-season={season} data-period={period}>
      <Sky period={period} />
      <div className={styles.terrain}>
        <Ridges season={season} />
        {season === "summer" && <Sea />}
        {(season === "winter" || christmas) && <Pines christmas={!!christmas} />}
        {(season === "spring" || season === "autumn") && !christmas && (
          <>
            <FloweringTree autumn={season === "autumn"} />
            <FloweringTree autumn={season === "autumn"} distant />
          </>
        )}
        {(season === "winter" || christmas) && <Cabin />}
        <Bank season={season} />
        {season === "winter" && <Snowman />}
        {period === "sunset" && <Bench />}
        {season !== "summer" && <Sprigs season={season} />}
      </div>
      {(season === "winter" || christmas) && <div className={styles.windowLight} />}
      <Weather season={season} period={period} christmas={christmas} />
    </div>
  );
});

export function Landscape({ season, period, christmas = false }: LandscapeProps) {
  const [base, setBase] = useState({ season, period, christmas });
  const changing = base.season !== season || base.period !== period || base.christmas !== christmas;
  useEffect(() => {
    if (!changing) return;
    const timeout = window.setTimeout(() => setBase({ season, period, christmas }), 840);
    return () => window.clearTimeout(timeout);
  }, [changing, season, period, christmas]);

  // Keep the incoming layer mounted after the dissolve so the weather and
  // wind continue at the same point in their animation.
  return (
    <div className={styles.landscape} aria-hidden="true">
      <Scene key={`${base.season}-${base.period}-${base.christmas}`} {...base} />
      {changing && (
        <Scene
          key={`${season}-${period}-${christmas}`}
          season={season}
          period={period}
          christmas={christmas}
        />
      )}
    </div>
  );
}
