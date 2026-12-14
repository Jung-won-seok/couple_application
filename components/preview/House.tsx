"use client";

import { useEffect, useId, useState } from "react";
import { Character } from "../Character";
import styles from "./House.module.css";

type HouseProps = {
  stage: 0 | 1 | 2;
  season: "spring" | "summer" | "autumn" | "winter";
  christmas?: boolean;
};

const outdoors = {
  spring: ["#ecd0e5", "#f6bfd3", "#fff0ec"],
  summer: ["#9bc9ca", "#78b7aa", "#e5f7b5"],
  autumn: ["#edb48a", "#da8a63", "#ffd38c"],
  winter: ["#a2b6d6", "#ccdbef", "#ffffff"],
};

function Materials({ id }: { id: string }) {
  const finishes = {
    plaster: ["#f6d9c8", "#ffecd7", "#f6d2ae"],
    maple: ["#f4c494", "#e9b481", "#c88561"],
    floor: ["#da9c78", "#f4c699", "#ffe3bf"],
    wall: ["#e59c7f", "#d28b72", "#b57563"],
    curtain: ["#8889bf", "#d6cfee", "#aaa9db"],
    linen: ["#fff7de", "#fffceb", "#ebc8b5"],
    quilt: ["#f3dfef", "#d7c7ec", "#b89ccd"],
    velvet: ["#c7dbfa", "#9ebce8", "#8098ca"],
    gold: ["#ffe0a2", "#edb25b", "#b77646"],
    sky: ["#91bbdd", "#c3e1f7", "#ffedcc"],
    twilight: ["#4b4787", "#8375b2", "#f9a797"],
    shine: ["#fffcef", "#fff1d2", "#fed38d"],
    green: ["#95be9b", "#528d80", "#376d69"],
    rug: ["#fdf0d9", "#fff9ec", "#f2d4bd"],
  };
  return (
    <defs>
      {Object.entries(finishes).map(([name, colors]) => (
        <linearGradient id={id + name} key={name} x2="0" y2="1">
          {colors.map((color, i) => (
            <stop key={i} offset={i / 2} stopColor={color} />
          ))}
        </linearGradient>
      ))}
      <radialGradient id={id + "shadow"}>
        <stop stopColor="#875664" stopOpacity=".35" />
        <stop offset="1" stopColor="#905f72" stopOpacity="0" />
      </radialGradient>
      <radialGradient id={id + "halo"}>
        <stop stopColor="#fffedb" />
        <stop offset=".43" stopColor="#ffe0a3" stopOpacity=".6" />
        <stop offset="1" stopColor="#ffcb8a" stopOpacity="0" />
      </radialGradient>
      <pattern id={id + "paper"} width="46" height="52" patternUnits="userSpaceOnUse">
        <path d="M0 0V52M5 0V52" stroke="#d58875" strokeOpacity=".11" strokeWidth="2" />
        <path d="M25 16l3 6-3 6-3-6z" fill="#e4aa8d" opacity=".35" />
        <circle cx="25" cy="33" r="1.7" fill="#fffbef" />
      </pattern>
      <pattern id={id + "stitches"} width="38" height="29" patternUnits="userSpaceOnUse">
        <path d="M0 0l38 29m0-29L0 29" fill="none" stroke="#9471b1" strokeOpacity=".2" />
        <path d="M19 10q1 4 5 4-4 1-5 5-1-4-5-5 4 0 5-4" fill="#fff6da" />
      </pattern>
      <clipPath id={id + "arch"}>
        <path d="M261 227V136a99 99 0 0 1 198 0v91Z" />
      </clipPath>
      <path id={id + "spark"} d="M0-9Q1-1 7 0 1 1 0 9-1 1-7 0-1-1 0-9Z" />
    </defs>
  );
}

function WindowView({ id, season }: Pick<HouseProps, "season"> & { id: string }) {
  const [hill, foliage, petals] = outdoors[season];
  return (
    <>
      <path d="M244 237V136a116 116 0 0 1 232 0v101Z" fill="#c17e70" opacity=".28" />
      <path d="M249 232V136a111 111 0 0 1 222 0v96Z" fill="#fffbeb" stroke="#d49c7c" strokeWidth="3" />
      <g clipPath={`url(#${id}arch)`}>
        <path d="M258 35H462V228H258Z" fill={`url(#${id}sky)`} />
        <g className={styles.afterDark}>
          <path d="M258 35H462V228H258Z" fill={`url(#${id}twilight)`} />
          <path d="M323 71a17 17 0 1 0 16 21 18 18 0 0 1-16-21" fill="#fff3cf" />
          <g fill="#fff8c8">
            <use href={`#${id}spark`} x="384" y="80" />
            <use href={`#${id}spark`} x="416" y="104" />
          </g>
        </g>
        <g className={styles.daylight}>
          <circle cx="398" cy="98" r="45" fill={`url(#${id}halo)`} />
          <circle cx="398" cy="98" r="18" fill="#fff6c5" />
          <path d="M259 112q0-20 22-18c14-32 48-21 50 3q18-1 17 15Z" fill="#fff9ef" />
        </g>
        <path d="M249 188q71-70 148-22 31-22 75-23v88H249Z" fill={hill} />
        <path d="M253 205q69-41 140-15 29-18 79-17v59H253Z" fill={foliage} />
        <path
          d="M280 217l29-52 6-27m-6 27 25-14m-31 27-15-23"
          stroke="#976663"
          strokeWidth="4"
          strokeLinecap="round"
          fill="none"
        />
        <path d="M239 175q-1-30 34-34c8-39 54-29 56-7q29-9 30 19-4 21-27 12-19 14-33 4-23 32-60 6" fill={foliage} />
        <path d="M267 145q20-42 49-21c16-1 17 4 19 11l11 1q16 2 12 17-17-6-26-1-22-3-28-13-12 15-37 6" fill={petals} />
        <path d="M399 186v-16l19-15 21 15v23Z" fill="#ffebca" />
        <path d="M392 172l26-24 27 24h-9l-18-16-18 16Z" fill="#b07571" />
        <path d="M412 181v-10h11v10Z" fill="#f9b774" />
        {season === "winter" ? (
          Array.from({ length: 18 }, (_, i) => (
            <circle
              key={i}
              cx={271 + ((i * 79) % 180)}
              cy={36 + ((i * 47) % 154)}
              className={styles.snow}
              style={{ animationDelay: -i * 0.7 + "s" }}
              fill={petals}
              r={1 + (i % 3) * 0.85}
            />
          ))
        ) : (
          <path
            d="M374 114q7-2 9 6 0-7 7-9m15 26q7-2 9 6 0-7 7-9"
            stroke="#6a608c"
            opacity=".8"
            strokeWidth="2.5"
            strokeLinecap="round"
            fill="none"
          />
        )}
        <path d="M264 208q50-32 100-17t106 0v42H258Z" fill={season === "winter" ? "#f2f6ff" : hill} />
        <path d="M281 132h163M360 27v220M250 188h220" fill="none" stroke="white" strokeWidth="9" />
        <path d="M281 137h163M365 27v220M250 193h220" fill="none" stroke="#caa689" strokeWidth="2" />
      </g>
      <rect x="232" y="229" width="255" height="14" rx="6" fill="#ca8a69" />
      <rect x="228" y="223" width="264" height="13" rx="6" fill="#fff5df" stroke="#daae90" strokeWidth="2" />
      <path d="M218 42H502" stroke="#aa7160" strokeWidth="7" strokeLinecap="round" />
      {[223, 497].map((x) => (
        <circle key={x} cx={x} cy="42" r="8" fill={`url(#${id}gold)`} />
      ))}
      {[false, true].map((flipped) => (
        <g key={String(flipped)} transform={flipped ? "translate(720 0) scale(-1 1)" : undefined}>
          <path
            d="M232 38q15-7 28 0t31 2c-3 52-8 84-35 127q12 39 10 90l-18 7-14-5-19 5q0-55 15-92c-8-56-5-89 2-134Z"
            fill={`url(#${id}curtain)`}
            stroke="#9988b1"
            strokeWidth="2"
          />
          <path
            d="M241 45q-10 75-4 115m34-115q-5 65-21 109m-2 28q5 48 3 74m-14-74q-10 47-9 72"
            fill="none"
            stroke="#fff5fa"
            strokeWidth="6"
            opacity=".45"
          />
          <path d="M223 164l37-6m-37 12 37-6" stroke="#d49753" strokeLinecap="round" strokeWidth="5" />
          <path d="M225 171l-13 18 7 5 8-19" fill="#edb666" />
        </g>
      ))}
    </>
  );
}

function Bedroom({ id, season }: Pick<HouseProps, "season"> & { id: string }) {
  const quilt = "M467 265l40-31 129 8 37 39 2 45q-12 11-27 4l-164-1q-24 3-28-16Z";
  return (
    <g strokeLinejoin="round" strokeLinecap="round">
      <ellipse cx="565" cy="343" rx="158" ry="34" fill={`url(#${id}shadow)`} />
      <path
        d="M499 255v-58q4-24 28-22 45-41 92 0 24 0 24 22v58Z"
        fill={`url(#${id}maple)`}
        stroke="#b9775c"
        strokeWidth="4"
      />
      <path d="M511 228v-30q0-14 22-14 40-37 80 0 19 0 19 14v30" stroke="#ffe1b4" strokeWidth="3" fill="none" />
      <path d="M482 203v62m167-62v64" stroke="#bc7c61" strokeWidth="13" />
      {[482, 649].map((x) => (
        <circle key={x} cx={x} cy="196" r="11" fill={`url(#${id}maple)`} stroke="#ae6a56" strokeWidth="2" />
      ))}
      <path d="M457 297l10 52h14l4-39m146 1 6 38h16l10-51" fill="#aa6553" />
      <path d="M465 264H665L665 326Q658 344 644 342H480Q455 341 455 319Z" fill={`url(#${id}wall)`} />
      <path d="M489 225q8-13 28-13h113q12 0 16 14l21 45H455Z" fill={`url(#${id}linen)`} />
      <g stroke="#d0a598" strokeWidth="2">
        <path d="M480 236q-8-8 3-18l13-23q3-8 19-6l38 5q13 0 7 13l-4 24q-5 12-16 11Z" fill={`url(#${id}linen)`} />
        <path d="M571 207q-3-13 12-12l35-6q18-2 23 12l7 23q4 9-7 12l-57 4q-17-2-13-15Z" fill={`url(#${id}linen)`} />
      </g>
      <path d={quilt} fill={`url(#${id}quilt)`} stroke="#ac84b1" strokeWidth="2" />
      <path d={quilt} fill={outdoors[season][1]} opacity=".47" />
      <path d={quilt} fill={`url(#${id}stitches)`} />
      <path d="M474 241q4-11 20-11l142 4q17 0 20 11l3 13-193-2Z" fill="#fff6ef" stroke="#eacfc4" strokeWidth="2" />
      <path d="M465 269q11 5 29 4h126q35-1 47 11l-1 15q-18-12-49-12H463Z" fill="#fffbfa" opacity=".44" />
      <path d="M467 322q-4-28 3-42m185 48q-4-25-1-39m-18 40q-4-21-2-37" stroke="#ac8cca" strokeWidth="3" fill="none" />
    </g>
  );
}

function Sofa({ id }: { id: string }) {
  return (
    <g stroke="#7d85b2" strokeWidth="2.5" strokeLinejoin="round">
      <path d="M72 330l3 36h14l6-36M242 330l4 36h13l6-36" fill="#b2795d" stroke="#955951" />
      <rect x="61" y="215" width="211" height="117" rx="34" fill={`url(#${id}velvet)`} />
      {[77, 168].map((x) => (
        <g key={x}>
          <rect x={x} y="224" width="89" height="76" rx="18" fill={`url(#${id}velvet)`} />
          <circle cx={x + 44} cy="254" r="4" fill="#8899c8" stroke="#d5e5ff" />
        </g>
      ))}
      <rect x="55" y="299" width="225" height="47" rx="18" fill={`url(#${id}velvet)`} />
      <rect x="64" y="283" width="205" height="35" rx="16" fill="#c3d6f5" />
      <path d="M82 299H253" stroke="#fff" opacity=".42" />
      <rect x="43" y="267" width="41" height="75" rx="20" fill={`url(#${id}velvet)`} />
      <rect x="246" y="267" width="41" height="75" rx="20" fill={`url(#${id}velvet)`} />
      <path
        d="M90 255q-3-9 5-10l37-2q8-1 9 7l4 31q1 6-7 6l-31 2q-10 0-11-6Z"
        transform="rotate(-8 118 265)"
        fill="#fbc6b8"
        stroke="#d28b88"
      />
      <path d="M113 262q-7-7-12 2-3 7 15 15 15-14 9-20-8-5-12 3" fill="#fff1d5" stroke="none" />
      <rect
        x="184"
        y="242"
        width="49"
        height="47"
        rx="9"
        fill="#ffedc3"
        stroke="#d8a978"
        transform="rotate(13 209 267)"
      />
      <use href={`#${id}spark`} x="209" y="267" fill="#db956b" stroke="none" />
    </g>
  );
}

function HousePlant({ id }: { id: string }) {
  return (
    <g className={styles.plant}>
      <path d="M55-20L28 132M55-20L85 133M55-20L56 143" stroke="#bb7c5a" strokeWidth="3" />
      <path d="M26 122h64l-11 36q-21 11-43 0Z" fill={`url(#${id}linen)`} stroke="#b77556" strokeWidth="2.5" />
      <path d="M29 130Q59 150 86 130M32 138Q59 158 84 138" stroke="#cf9b73" strokeWidth="3" fill="none" />
      <path d="M15 222q-8-99 32-104 62-35 56 63M59 113q-9-30-23-28" stroke="#587d61" fill="none" strokeWidth="3" />
      {[
        [24, 126, -57],
        [47, 124, -23],
        [54, 119, 16],
        [76, 117, 60],
        [30, 127, 140],
        [22, 158, 85],
        [14, 160, -33],
        [18, 190, 142],
        [15, 199, -31],
        [18, 210, 162],
        [83, 120, 113],
        [99, 144, 157],
        [104, 162, 56],
        [103, 178, 201],
        [66, 122, 196],
      ].map(([x, y, angle], i) => (
        <g key={i} transform={`translate(${x} ${y}) rotate(${angle})`}>
          <path d="M0 0Q-23-15 0-37Q21-10 0 0" fill={i % 3 === 0 ? "#7ab494" : `url(#${id}green)`} />
          <path d="M0-4V-25" stroke="#d2dca7" strokeWidth="1.8" fill="none" opacity=".65" />
        </g>
      ))}
    </g>
  );
}

function PhotoFrames({ id }: { id: string }) {
  return (
    <g>
      <path d="M502 45q53 61 157 14" stroke="#b9816d" strokeWidth="2.5" fill="none" />
      {[529, 596].map((x, i) => (
        <g key={x} transform={`translate(${x} ${i ? 80 : 78}) rotate(${i ? -9 : 8} 26 0)`}>
          <rect x="2" y="5" width="55" height="66" rx="3" fill="#9b4a51" opacity=".22" />
          <rect width="55" height="66" rx="3" fill="#fffdf5" stroke="#d6af98" strokeWidth="2" />
          <path d="M6 6h43v45H6Z" fill={`url(#${id}${i ? "sky" : "twilight"})`} />
          <circle cx={i ? 21 : 35} cy={i ? 17 : 20} r="6" fill="#ffefbf" />
          <path d="M6 41l13-19 11 16 9-8 10 11v10H6Z" fill={i ? "#539d90" : "#83749d"} />
          <path d="M6 46q22-7 43-3v8H6Z" fill={i ? "#b1d9be" : "#a79ed1"} />
          <rect x="24" y="-10" width="7" height="18" rx="3" fill="#c0825e" />
        </g>
      ))}
    </g>
  );
}

function Suitcase({ id }: { id: string }) {
  return (
    <g transform="translate(536 382) rotate(7 55 37)">
      <ellipse cx="51" cy="77" rx="75" ry="21" fill={`url(#${id}shadow)`} />
      <path d="M30 7v-11q0-5 6-5h25q6 0 6 5V7" fill="none" stroke="#955e58" strokeWidth="7" />
      <rect x="-6" y="0" width="106" height="74" rx="13" fill="#96696b" />
      <rect width="105" height="72" rx="12" fill={`url(#${id}velvet)`} stroke="#8c6570" strokeWidth="3" />
      <path d="M18 0V72M87 0V72" stroke="#ad6e54" strokeWidth="10" />
      <path d="M14 0V72M83 0V72" stroke="#e9b484" strokeWidth="2" />
      <path d="M0 12Q0-1 13 0v12ZM92 0q13-1 13 13H92ZM0 59H13v13Q0 72 0 59M92 59h13q0 13-13 13Z" fill="#d89864" />
      <circle cx="59" cy="31" r="15" fill="#ffcf95" stroke="#fff7ec" strokeWidth="4" />
      <path d="M46 35l8-10 6 7 5-4 6 8q-14 18-25-1" fill="#748d90" />
      <rect x="24" y="35" width="23" height="16" rx="1" fill="#fdedcb" transform="rotate(-20 36 43)" />
      <path d="M30 47l10-4" stroke="#c79a7b" strokeWidth="3" />
    </g>
  );
}

function Gramophone({ id }: { id: string }) {
  return (
    <g transform="translate(22 388)" strokeLinejoin="round">
      <ellipse cx="64" cy="105" rx="92" ry="26" fill={`url(#${id}shadow)`} />
      <path d="M14 82l5 24h9l3-24m68 0 2 24h9l7-24" fill="#8b5148" />
      <rect x="4" y="16" width="118" height="75" rx="9" fill={`url(#${id}wall)`} stroke="#a56050" strokeWidth="3" />
      <rect x="12" y="31" width="70" height="50" rx="5" fill="#864c42" />
      {[0, 1, 2, 3, 4].map((n) => (
        <rect
          key={n}
          x={15 + n * 11}
          y={38 + (n % 3) * 3}
          width="10"
          height={42 - (n % 3) * 3}
          rx="2"
          fill={["#d5b3ba", "#809ac3", "#f5c691", "#f6ebd4", "#ab9bcc"][n]}
        />
      ))}
      <rect x="91" y="34" width="22" height="43" rx="11" fill="#8b5343" />
      <path d="M100 37v36m6-36v36" stroke="#e7ac7c" strokeWidth="2" />
      <path d="M0 12L15-4H115l15 16v8H0Z" fill={`url(#${id}maple)`} stroke="#ac6a51" strokeWidth="3" />
      <ellipse cx="62" cy="1" rx="38" ry="8" fill="#4e3f59" />
      <ellipse cx="62" cy=".5" rx="10" ry="3.8" fill="#ffd073" />
      <path d="M97 1Q96-24 55-37" stroke="#bd8047" strokeWidth="8" fill="none" />
      <path d="M27-30l45 3 13-6-17-40Z" fill={`url(#${id}gold)`} stroke="#a65f42" strokeWidth="3" />
      <ellipse
        cx="46"
        cy="-52"
        rx="31"
        ry="21"
        transform="rotate(-36 46 -52)"
        fill="#cc7e49"
        stroke="#ffe2a1"
        strokeWidth="5"
      />
      <ellipse cx="53" cy="-44" rx="11" ry="7" transform="rotate(-36 53 -44)" fill="#8d5048" />
      <path d="M70-39l16 2" stroke="#ffdc84" strokeWidth="4" />
    </g>
  );
}

function Tree({ id }: { id: string }) {
  return (
    <g transform="translate(647 359)">
      <ellipse cy="35" rx="84" ry="22" fill={`url(#${id}shadow)`} />
      <path d="M-31-17h62l-7 49h-48Z" fill="#bd715a" />
      {[0, 1, 2].map((i) => (
        <path
          key={i}
          transform={`translate(0 ${-i * 46}) scale(${1 - i * 0.18})`}
          d="M0-128Q-28-62-72-9Q-62 4-40-4Q-29 9-8 1Q2 12 21 1Q39 9 52-3Q67 3 72-9Q27-69 0-128"
          fill={`url(#${id}green)`}
          stroke="#427266"
          strokeWidth="3"
        />
      ))}
      <path
        d="M-26-122q26 26 53-2m-72 45q41 29 87-4m-101 49q54 30 117 0"
        stroke="#ffdaa1"
        strokeWidth="3"
        fill="none"
      />
      <circle cy="-169" r="55" fill={`url(#${id}halo)`} />
      <path
        d="M0-190l7 14 16 3-12 11 3 16-14-8-14 8 3-16-12-11 16-3Z"
        stroke="#fff6ce"
        strokeWidth="3"
        fill="#ffcf66"
      />
      {[-20, 12, -31, 1, 30, -47, -14, 19, 49].map((x, i) => (
        <circle
          key={i}
          cx={x}
          cy={[-113, -129, -78, -87, -87, -35, -49, -21, -47][i]}
          r="6"
          fill={["#fff6a9", "#ffaaa1", "#c4c3ff"][i % 3]}
          className={styles.bauble}
          style={{ animationDelay: -i * 0.4 + "s" }}
        />
      ))}
    </g>
  );
}

function TeaTable() {
  return (
    <g transform="translate(360 450)" strokeLinejoin="round">
      <ellipse cy="55" rx="111" ry="28" fill="#9e736c" opacity=".19" />
      <path
        d="M-68 10l-8 45q8 12 16 2l13-42M68 10l8 45q-8 12-16 2l-13-42"
        fill="#bd7861"
        stroke="#975341"
        strokeWidth="3"
      />
      <path d="M-108 0v12c0 47 216 47 216 0V0Z" fill="#d89465" stroke="#a9624c" strokeWidth="3" />
      <ellipse rx="108" ry="33" fill="#ffd29b" stroke="#bd7757" strokeWidth="3" />
      <ellipse rx="101" ry="27" stroke="#ffedc5" strokeWidth="2.5" fill="none" />
      {[-1, 1].map((side) => (
        <g key={side} transform={`translate(${side * 55} -6) scale(${side} 1)`}>
          <ellipse rx="26" ry="8" fill="#c6876e" opacity=".5" />
          <ellipse cy="-4" rx="24" ry="8" fill="#fff8e8" />
          <path d="M10-20q20-6 16 6-2 8-15 7" fill="none" stroke={side < 0 ? "#7a9ace" : "#ab85c5"} strokeWidth="5" />
          <path
            d="M-17-25h34l-3 16q-1 10-14 9T-14-9Z"
            fill={side < 0 ? "#99c5ee" : "#cfade8"}
            stroke="#a3747d"
            strokeWidth="2"
          />
          <ellipse cy="-25" rx="17" ry="5" fill="#9e6552" stroke="#fff4d3" strokeWidth="3" />
          <path
            d="M-3-34q9-6 2-12t3-13"
            className={styles.steam}
            stroke="#fffaf0"
            strokeWidth="3.5"
            strokeLinecap="round"
            fill="none"
          />
        </g>
      ))}
      <ellipse cy="8" rx="31" ry="13" fill="#d8a582" />
      <ellipse cy="5" rx="32" ry="13" fill="#fffcec" />
      <ellipse cy="4" rx="26" ry="9" fill="#eecab2" />
      {[-11, 11, 1].map((x, i) => (
        <g key={i} transform={`translate(${x} ${i === 2 ? -4 : 4})`}>
          <ellipse rx="11" ry="7" fill="#efb166" stroke="#b86c48" strokeWidth="2" />
          <path d="M-4-1h1m7-1h1M1 3h1" stroke="#995740" strokeWidth="3" strokeLinecap="round" />
        </g>
      ))}
    </g>
  );
}

function Room({ stage, season, christmas }: HouseProps) {
  const id = useId().replace(/:/g, "");
  return (
    <svg className={styles.scene} viewBox="0 0 720 560" aria-hidden="true">
      <Materials id={id} />
      <rect width="720" height="560" fill={`url(#${id}plaster)`} />
      <rect width="720" height="304" fill={`url(#${id}paper)`} />
      <path d="M0 219H720V310H0Z" fill={`url(#${id}maple)`} />
      {Array.from({ length: 24 }, (_, i) => (
        <path key={i} d={`M${i * 31} 221v82`} stroke="#b77562" opacity=".35" strokeWidth="2" />
      ))}
      <path d="M0 221H720M0 298H720" stroke="#b97760" fill="none" strokeWidth="13" />
      <path d="M0 216H720M0 293H720" stroke="#ffd8a7" fill="none" strokeWidth="4" />
      <path d="M0 0h42v304L0 345ZM720 0h-42v304l42 41Z" fill="#9c5b5f" opacity=".17" />
      <path d="M0 345l42-41H678l42 41V560H0Z" fill={`url(#${id}floor)`} />
      <g stroke="#bf785e" strokeWidth="2" opacity=".4" fill="none">
        {Array.from({ length: 13 }, (_, i) => (
          <path key={i} d={`M${48 + i * 52} 305l${(i - 6) * 50} 256`} />
        ))}
        <path d="M36 407h72m50 43h87m245-25h82m-51 81h92m-30-63h73m-448 99h104m-337-26h87" />
      </g>
      <path d="M282 228h169L720 475v85H334Z" className={styles.daylight} fill="#ffffde" opacity=".36" />
      <WindowView id={id} season={season} />
      {stage > 0 && <PhotoFrames id={id} />}
      <ellipse cx="360" cy="431" rx="265" ry="119" fill="#c58b7c" opacity=".45" />
      <ellipse cx="360" cy="422" rx="265" ry="119" fill={`url(#${id}rug)`} stroke="#f2d8ce" strokeWidth="5" />
      <ellipse cx="360" cy="422" rx="249" ry="107" fill="none" stroke="#d18e90" strokeWidth="2" strokeDasharray="8 5" />
      <ellipse cx="360" cy="422" rx="237" ry="98" fill="none" stroke="#efd1c0" strokeWidth="6" />
      <ellipse cx="159" cy="345" rx="175" ry="42" fill={`url(#${id}shadow)`} />
      {stage === 2 ? (
        <Sofa id={id} />
      ) : (
        <g>
          <rect
            x="59"
            y="303"
            width="121"
            height="41"
            rx="20"
            fill={`url(#${id}velvet)`}
            stroke="#8697bc"
            strokeWidth="2"
          />
          <rect
            x="69"
            y="280"
            width="117"
            height="38"
            rx="19"
            fill={`url(#${id}linen)`}
            stroke="#dcaf98"
            strokeWidth="2"
          />
          <rect
            x="69"
            y="267"
            width="109"
            height="29"
            rx="14"
            fill={`url(#${id}quilt)`}
            stroke="#ae8baa"
            strokeWidth="2"
          />
        </g>
      )}
      {stage > 0 && (
        <g transform="translate(23 0) scale(.84)">
          <HousePlant id={id} />
        </g>
      )}
      <Bedroom id={id} season={season} />
      {christmas && <Tree id={id} />}
      {stage > 0 && <Suitcase id={id} />}
      {stage === 2 && <Gramophone id={id} />}
      <rect width="720" height="560" fill="#322555" className={styles.tint} />
      <g className={styles.afterDark}>
        <ellipse cx="150" cy="138" rx="247" ry="278" fill={`url(#${id}halo)`} opacity=".85" />
        <ellipse cx="377" cy="402" rx="332" ry="193" fill={`url(#${id}halo)`} opacity=".48" />
        <path d="M218 40q139 126 284 0" fill="none" stroke="#68576b" strokeWidth="2" />
        {Array.from({ length: 11 }, (_, i) => {
          const x = (i + 1) / 12;
          return (
            <g key={i} transform={`translate(${218 + 284 * x} ${44 + 252 * x * (1 - x)})`}>
              <circle r="16" fill={`url(#${id}halo)`} opacity=".76" />
              <circle r="4.8" fill="#fffbd3" />
            </g>
          );
        })}
      </g>
      <g className={styles.pendant}>
        <path d="M150-10V66" stroke="#735052" strokeWidth="4" />
        <rect x="137" y="57" width="26" height="20" rx="7" fill={`url(#${id}gold)`} />
        <ellipse cx="150" cy="119" rx="51" ry="11" fill="#bd7452" />
        <ellipse cx="150" cy="122" rx="16" ry="17" fill="#fff9db" stroke="#dfad83" strokeWidth="2" />
        <path
          d="M96 119l21-46q31-9 66 0l21 46Q150 131 96 119"
          fill={`url(#${id}shine)`}
          stroke="#b27b5d"
          strokeWidth="3"
        />
        <path d="M127 75l-15 45m27-46-5 49m27-49 5 49m7-48 15 45" stroke="#efb681" strokeWidth="3" fill="none" />
        <path d="M189 125v37" stroke="#9a6659" strokeWidth="2" />
        <circle cx="189" cy="162" r="5" fill={`url(#${id}gold)`} />
      </g>
    </svg>
  );
}

export function House({ stage, season, christmas = false }: HouseProps) {
  const [lit, setLit] = useState(false);
  const [hugging, setHugging] = useState(false);
  useEffect(() => {
    if (!hugging) return;
    const timer = window.setTimeout(() => setHugging(false), 2350);
    return () => window.clearTimeout(timer);
  }, [hugging]);

  return (
    <div className={styles.house} data-lit={lit} data-hugging={hugging} role="group" aria-label="둘만의 집">
      <Room stage={stage} season={season} christmas={christmas} />
      <button
        type="button"
        className={styles.lamp}
        aria-label="저녁 조명"
        aria-pressed={lit}
        onClick={() => setLit(!lit)}
      />
      {(["won", "yana"] as const).map((person) => (
        <button
          key={person}
          type="button"
          className={styles.friend}
          data-person={person}
          aria-label={person === "won" ? "원석이가 야나를 안아 주기" : "야나가 원석이를 안아 주기"}
          aria-pressed={hugging}
          onClick={() => setHugging(!hugging)}
        >
          <Character
            person={person}
            action={hugging ? "hug" : "sit"}
            season={season}
            outfit={christmas ? "christmas" : "normal"}
          />
        </button>
      ))}
      <svg className={styles.scene} viewBox="0 0 720 560" aria-hidden="true">
        <TeaTable />
      </svg>
    </div>
  );
}
