"use client";

import { useId } from "react";
import styles from "./Character.module.css";

export type Action =
  | "idle"
  | "wave"
  | "tilt"
  | "smile"
  | "walk"
  | "run"
  | "look"
  | "hold"
  | "hug"
  | "sleep"
  | "stretch"
  | "rub"
  | "sit"
  | "gaze"
  | "wag"
  | "jump"
  | "ears"
  | "shy"
  | "play";

type Season = "spring" | "summer" | "autumn" | "winter";
type Outfit = "christmas" | "party" | "normal";
type CharacterProps = {
  person: "won" | "yana";
  action?: Action;
  season?: Season;
  outfit?: Outfit;
  className?: string;
};

function Palette({ id, puppy }: { id: string; puppy: boolean }) {
  return (
    <defs>
      <radialGradient id={id + "fur"} cx=".46" cy=".34" r=".68">
        <stop stopColor={puppy ? "#fffbec" : "#fffefa"} />
        <stop offset=".68" stopColor={puppy ? "#fff0cd" : "#fffaf7"} />
        <stop offset=".9" stopColor={puppy ? "#fbd8a5" : "#f5e6ed"} />
        <stop offset="1" stopColor={puppy ? "#efbd8e" : "#e2d5e9"} />
      </radialGradient>
      <linearGradient id={id + "ear"} x1=".15" x2=".54" y2="1">
        <stop stopColor={puppy ? "#ffd89f" : "#efa6bb"} />
        <stop offset=".53" stopColor={puppy ? "#efad74" : "#ffbcc5"} />
        <stop offset="1" stopColor={puppy ? "#c9845b" : "#ffdedc"} />
      </linearGradient>
      <linearGradient id={id + "cloth"} x1=".18" x2=".66" y2="1">
        <stop stopColor={puppy ? "#a1e2ff" : "#f7d6ff"} />
        <stop offset=".52" stopColor={puppy ? "#68b4f3" : "#c9a4fa"} />
        <stop offset="1" stopColor={puppy ? "#4186dc" : "#986cda"} />
      </linearGradient>
      <linearGradient id={id + "red"} x2=".55" y2="1">
        <stop stopColor="#ff9088" />
        <stop offset=".55" stopColor="#eb5362" />
        <stop offset="1" stopColor="#c9324e" />
      </linearGradient>
      <radialGradient id={id + "blush"}>
        <stop stopColor="#ff9186" />
        <stop offset=".64" stopColor="#ffa6a0" stopOpacity=".84" />
        <stop offset="1" stopColor="#ff9994" stopOpacity="0" />
      </radialGradient>
    </defs>
  );
}

const mirror = "translate(200 0) scale(-1 1)";

function PuppyEars({ ear }: { ear: string }) {
  return (
    <>
      {[false, true].map((right) => (
        <g key={String(right)} transform={right ? mirror : undefined}>
          <g className={styles.floppy}>
            <path
              d="M57 53C42 43 32 55 27 75C22 91 9 101 22 113C37 127 59 112 59 90Q60 82 57 79"
              fill={ear}
            />
            <path
              d="M23 102C20 116 41 121 51 103Q33 115 23 102"
              stroke="none"
              fill="#be7851"
              opacity=".51"
            />
            <path d="M34 77Q37 61 46 58" fill="none" stroke="#ffe2b0" strokeWidth="3.6" />
            <path d="M35 107l2-3m5 2 1-3" stroke="#ad6945" strokeWidth="1.7" />
          </g>
        </g>
      ))}
    </>
  );
}

function BunnyBow({ cloth }: { cloth: string }) {
  return (
    <g transform="translate(139 59) rotate(19)" stroke="#755688" strokeWidth="2.9" fill={cloth}>
      <path d="M-1-2C-9-12-20-17-23-9C-27-1-25 14-17 13Q-9 13 0 4Q13 17 20 11C25 5 25-11 18-13Q12-15-1-2Z" />
      <path d="M-16-2L-5 1L-14 5M14-4L4 0L14 4" fill="none" strokeWidth="2" stroke="#9c72cc" />
      <path d="M-19-7Q-18-11-12-7M10-6Q17-12 18-7" fill="none" stroke="#f4dcff" strokeWidth="2.4" />
      <rect x="-6" y="-6" width="12" height="13" rx="5" />
      <path d="M-2-2L1-3" stroke="#fdf1ff" strokeWidth="2.2" />
    </g>
  );
}

function BunnyEars({ ear }: { ear: string }) {
  return (
    <>
      {[false, true].map((right) => (
        <g key={String(right)} transform={right ? mirror : undefined}>
          <g className={styles.upright}>
            <path d="M61 75C49 44 47 10 61 7C80 3 86 39 89 63Z" />
            <path d="M65 62C58 35 57 17 63 17C71 16 76 43 78 61Z" fill={ear} stroke="none" />
            <path d="M59 25Q59 17 63 17" fill="none" stroke="#fff0ec" strokeWidth="2.5" />
          </g>
        </g>
      ))}
    </>
  );
}

function Face({ puppy, action, blush }: { puppy: boolean; action: Action; blush: string }) {
  const asleep = action === "sleep" || action === "rub";
  const happy = ["smile", "wave", "hug", "jump", "stretch", "wag", "shy"].includes(action);
  const delighted = ["run", "jump", "smile", "wave", "wag"].includes(action);
  return (
    <g transform={puppy ? "translate(6 -2)" : "translate(-6 1)"}>
      {puppy && (
        <path
          d="M77 109C77 98 87 92 100 92S123 98 123 109Q123 123 100 124Q77 123 77 109"
          stroke="none"
          fill="#fffbee"
        />
      )}
      {[false, true].map((right) => (
        <g key={String(right)} transform={right ? mirror : undefined}>
          <ellipse
            cx="64"
            cy="105"
            rx={action === "shy" ? 17 : 14}
            ry="10"
            fill={blush}
            stroke="none"
          />
          <path d="M60 106l1-3m6 4 1-3" stroke="#fff2e5" strokeWidth="2" />
          {puppy && <path d="M70 78Q74 74 79 76" fill="none" stroke="#b5784b" strokeWidth="2.8" />}
          {asleep ? (
            <path d="M66 94Q74 102 82 94" fill="none" />
          ) : happy ? (
            <path d="M67 95Q73 84 81 94" fill="none" strokeWidth="3.8" />
          ) : (
            <g className={styles.blink}>
              <ellipse cx="74" cy="93" rx="6.1" ry="7.6" fill="#47323c" stroke="none" />
              <path d="M71 97Q74 100 77 97" stroke="#89595a" strokeWidth="2" fill="none" />
              <circle cx={right ? 76 : 72} cy="90" r="2.3" fill="#fffef8" stroke="none" />
              {!puppy && <path d="M70 90L66 88" strokeWidth="2.6" />}
            </g>
          )}
        </g>
      ))}
      <g stroke="#573b42" strokeWidth="2.8" fill="none">
        {asleep ? (
          <ellipse cx="100" cy="108" rx="3" ry="3.4" fill="#a36564" strokeWidth="1.7" />
        ) : (
          <>
            {delighted && (
              <g>
                <path d="M91 106C92 123 108 123 109 106L100 104Z" fill="#773e4a" />
                <path d="M95 114Q100 109 105 114Q100 121 95 114" stroke="none" fill="#ff979d" />
              </g>
            )}
            <path d="M90 104Q94 111 100 104Q106 111 110 104M100 104V100" />
          </>
        )}
        {puppy ? (
          <g>
            <path d="M93 97C93 92 107 92 107 97Q100 107 93 97Z" fill="#513943" strokeWidth="1.9" />
            <path d="M96 96L99 95.5" stroke="#e3c4ad" strokeWidth="1.9" />
          </g>
        ) : (
          <path
            d="M96 98Q100 95 104 98Q100 105 96 98"
            fill="#e3959f"
            stroke="#985c71"
            strokeWidth="1.7"
          />
        )}
      </g>
    </g>
  );
}

function Hat({
  outfit,
  cloth,
  red,
  puppy,
}: {
  outfit: Outfit;
  cloth: string;
  red: string;
  puppy: boolean;
}) {
  if (outfit === "party") {
    return (
      <g transform={puppy ? "translate(83 48) rotate(-16)" : "translate(100 55)"} strokeWidth="2.7">
        <path d="M-19 0L-1-37L19 0Q0 8-19 0Z" fill={cloth} />
        <path d="M-15-4L11-12M-9-19L4-24" stroke="#fff5c1" strokeWidth="5" />
        <circle cy="-38" r="6" fill="#ffda78" />
      </g>
    );
  }
  if (outfit === "christmas") {
    return (
      <g
        transform={puppy ? "translate(96 45) rotate(-6)" : "translate(100 58) rotate(6) scale(.82)"}
        strokeWidth="3.3"
      >
        <path d="M-42-2Q-32-33 0-36C26-40 49-30 53-15Q47-17 38-16L42 0Z" fill={red} />
        <path d="M-27-17Q-22-25-7-29" stroke="#ffc5b2" fill="none" strokeWidth="3" />
        <circle cx="56" cy="-13" r="11" fill="#fffbed" />
        <path d="M-45-10Q0-17 44-10C56-9 54 10 43 9Q0 5-44 9C-57 10-58-8-45-10Z" fill="#fffdf4" />
      </g>
    );
  }
  return (
    <g
      transform={puppy ? "translate(97 48) rotate(-4)" : "translate(100 56) scale(.91)"}
      stroke={puppy ? "#4d6189" : "#745789"}
      strokeWidth="3"
    >
      <path d="M-43 1Q-43-35-4-35Q35-37 42-2" fill={cloth} />
      <path
        d="M-28-6Q-29-28-11-32M-12-6Q-14-25-6-32M5-6Q5-24-2-32M23-6Q21-24 6-32"
        fill="none"
        stroke="#fff"
        strokeOpacity=".5"
        strokeWidth="2.5"
      />
      <path d="M-45-8Q0-15 44-8Q53-7 52 2Q51 11 43 10Q0 5-44 10C-56 11-57-7-45-8Z" fill={cloth} />
      <path d="M-44-3Q-15-7 9-6" stroke="#fff" strokeOpacity=".65" fill="none" strokeWidth="2" />
      <circle cx="-5" cy="-34" r="10" fill="#fffefa" />
      <rect x="17" y="-6" width="16" height="12" rx="2" fill="#fff4d2" strokeWidth="2" />
      <path d="M22 0h6" strokeWidth="1.6" />
    </g>
  );
}

function Neckwear({ puppy, cloth }: { puppy: boolean; cloth: string }) {
  if (!puppy) {
    return (
      <g stroke="#705088" strokeWidth="2.7">
        <path d="M66 118Q100 127 134 118L140 134Q125 150 100 139Q74 152 60 134Z" fill={cloth} />
        <path
          d="M68 135Q81 142 95 136M106 136Q120 141 132 134"
          fill="none"
          stroke="#fff0fc"
          strokeWidth="2.4"
        />
        <circle cx="100" cy="141" r="5" fill="#ffde89" />
      </g>
    );
  }
  return (
    <g fill={cloth} stroke="#475c86" strokeWidth="3">
      <path d="M74 125Q66 143 54 148L72 158Q85 151 91 130Z" />
      <path d="M66 141L79 148M62 145L76 152" stroke="#d1f3ff" strokeWidth="2" />
      <path d="M62 116Q100 124 138 116L139 132Q126 142 104 150Q99 152 94 150Q75 142 61 132Z" />
      <path
        d="M69 131Q89 143 100 144Q122 136 130 131"
        stroke="#caedff"
        strokeDasharray="3 5"
        strokeWidth="2.3"
        fill="none"
      />
      <path
        d="M104 132L107 137L113 138L109 142L109 148L104 145L99 148L100 142L96 138L102 137Z"
        fill="#ffdc79"
        stroke="#8e6254"
        strokeWidth="1.7"
      />
    </g>
  );
}

function Activity({ season }: { season?: Season }) {
  switch (season) {
    case "spring":
      return (
        <g>
          <path d="M48 160Q38 152 35 122" stroke="#508756" strokeWidth="4" fill="none" />
          <path
            d="M39 148Q22 149 20 134Q35 134 39 148"
            fill="#adcf73"
            stroke="#64875b"
            strokeWidth="2"
          />
          <g transform="translate(34 119)" stroke="#ad6076" strokeWidth="2.2">
            <path
              d="M-6-7C-9-20 9-20 6-7C18-16 24 2 10 3C22 13 7 22 1 10C-6 23-20 12-10 3C-24 2-17-15-6-7Z"
              fill="#ffb4ce"
            />
            <circle r="5.5" fill="#ffe17e" />
          </g>
        </g>
      );
    case "summer":
      return (
        <g transform="translate(37 125) rotate(-10)" strokeWidth="2.8">
          <path d="M-14 1L0 34L14 1Z" fill="#ffc881" />
          <path d="M-9 9L5 19M-6 17L8 8" stroke="#c58958" strokeWidth="1.8" />
          <path
            d="M-14-3C-15-25 15-24 14-4Q23 3 15 6Q9 8 6 5C5 17-3 16-4 7Q-16 11-18 4Q-19 0-14-3"
            fill="#ffb5c8"
          />
          <path d="M-8-8Q-6-13 0-13" stroke="#fff9e8" strokeWidth="3" fill="none" />
          <path d="M1-1l3-2M8-9l2 3M-8 2l1-2" stroke="#b76088" strokeWidth="2" />
        </g>
      );
    case "autumn":
      return (
        <g stroke="#a05b45" strokeWidth="2.3">
          <path d="M46 158L30 118" />
          <path
            d="M40 143L19 138L23 134L13 123L27 124L25 106L36 120L42 114L42 128L53 126Z"
            fill="#ff9353"
          />
          <path d="M40 143L30 119" stroke="#ffdf90" />
        </g>
      );
    case "winter":
      return (
        <g transform="translate(40 134)" stroke="#717692" strokeWidth="2.6">
          <circle r="19" fill="#dceaff" />
          <path d="M-15-4C-10-24 14-17 15-1C11 7 1 12-11 9Q-18 5-15-4" fill="#fff" stroke="none" />
          <path d="M-8 5h2M1-8h2M8 9h2" stroke="#abc8ee" />
        </g>
      );
  }
  return null;
}

function Paw({ action, inner = false }: { action: Action; inner?: boolean }) {
  if (inner && (action === "hold" || action === "hug")) {
    return (
      <path d="M136 128Q150 136 167 127C187 117 194 139 178 147Q157 157 132 146C121 140 126 126 136 128Z" />
    );
  }
  const atCheek = action === "shy" || (action === "rub" && !inner);
  const waving = action === "stretch" || (action === "wave" && !inner);
  return (
    <g transform={inner ? mirror : undefined}>
      {atCheek ? (
        <path d="M59 142C43 133 58 101 74 99Q92 94 91 108Q90 117 78 123L75 137Q69 147 59 142Z" />
      ) : (
        <path d="M61 125Q49 128 43 145C38 159 52 167 60 158L72 141Q79 123 61 125Z" />
      )}
      {waving && (
        <g fill="#efa89f" stroke="none" transform="translate(54 148) rotate(33)">
          <ellipse rx="5.8" ry="4.7" />
          <circle cx="-5" cy="6" r="1.8" />
          <circle cy="7" r="1.8" />
          <circle cx="5" cy="6" r="1.8" />
        </g>
      )}
    </g>
  );
}

/** The two rigs share a 200-unit stage. The puppy faces right, the rabbit faces left. */
export function Character({
  person,
  action = "idle",
  season,
  outfit = "normal",
  className,
}: CharacterProps) {
  const id = "pet-" + useId().replace(/:/g, "") + "-";
  const puppy = person === "won";
  const paint = (name: string) => "url(#" + id + name + ")";
  const fur = paint("fur");
  const cloth = paint("cloth");
  const santa = outfit === "christmas";
  const sitting = action === "sit" || action === "sleep" || action === "gaze";
  const wearingCoat = santa || season === "winter" || season === "autumn";
  const playing = action === "play";

  return (
    <svg
      className={[styles.character, className].filter(Boolean).join(" ")}
      viewBox="0 0 200 200"
      width="200"
      height="200"
      fill={fur}
      stroke="#644a4a"
      strokeWidth="3.5"
      strokeLinejoin="round"
      strokeLinecap="round"
      data-person={person}
      data-action={action}
      aria-hidden="true"
      focusable="false"
    >
      <Palette id={id} puppy={puppy} />
      <g className={styles.pose}>
        {puppy ? (
          <g className={styles.tail}>
            <path d="M70 153Q39 171 32 140C30 130 17 127 15 141C9 170 41 185 72 166Z" />
            <path
              d="M17 143Q24 148 32 143Q38 161 53 161Q40 167 26 159Q18 155 17 143"
              fill={paint("ear")}
              stroke="none"
            />
          </g>
        ) : (
          <path d="M132 149C134 139 148 140 150 145C162 147 161 163 154 166Q148 174 138 168Z" />
        )}
        <g className={styles.breath}>
          <path d="M69 111C58 123 55 144 58 163C61 181 79 182 100 182S139 181 142 163Q147 132 131 111Z" />
          {wearingCoat && (
            <g>
              <path
                d="M68 114Q52 136 58 162Q99 177 142 162Q147 135 132 114Z"
                fill={santa ? paint("red") : cloth}
              />
              {santa ? (
                <>
                  <path
                    d="M100 140V167M61 160Q100 173 139 160"
                    stroke="#fff9ec"
                    strokeWidth="8"
                    fill="none"
                  />
                  <path d="M61 151Q100 164 139 151" fill="none" stroke="#553e58" strokeWidth="7" />
                  <rect x="93" y="152" width="14" height="11" rx="2" fill="#ffd782" strokeWidth="2.2" />
                </>
              ) : (
                <path
                  d="M68 151L77 157L85 152L92 159L100 154L108 159L116 152L123 157L132 151M68 160Q100 170 132 160"
                  fill="none"
                  stroke="#fff"
                  strokeOpacity=".7"
                  strokeWidth="2.5"
                />
              )}
            </g>
          )}
          {!wearingCoat && season === "summer" && (
            <path d="M65 122H135L141 150Q100 165 59 150Z" fill={cloth} />
          )}
          <Neckwear puppy={puppy} cloth={cloth} />
        </g>
        {[false, true].map((right) => (
          <g key={String(right)} transform={right ? mirror : undefined}>
            <g className={right ? styles.rightLeg : styles.leftLeg}>
              {sitting ? (
                <>
                  <path d="M91 174C92 190 68 193 62 181Q54 162 69 157Q89 152 91 174Z" />
                  <g fill="#efb0ac" stroke="none">
                    <ellipse cx="75" cy="176" rx="7.5" ry="6" />
                    <circle cx="68" cy="167" r="2.5" />
                    <circle cx="75" cy="165" r="2.5" />
                    <circle cx="82" cy="167" r="2.5" />
                  </g>
                </>
              ) : (
                <>
                  <path d="M90 171Q95 188 80 188C69 189 58 188 59 179Q60 168 72 169Q83 166 90 171Z" />
                  <path
                    d="M66 185Q65 182 67 180M73 186Q72 182 74 181"
                    stroke="#c39a84"
                    strokeWidth="1.9"
                  />
                </>
              )}
            </g>
          </g>
        ))}
        <g className={styles.head}>
          {!puppy && <BunnyEars ear={paint("ear")} />}
          {puppy ? (
            <>
              <path d="M41 79Q47 43 88 42L83 35Q96 33 103 41Q108 34 120 37L115 43Q151 45 159 78C168 114 143 132 100 132S30 115 41 79Z" />
              <path d="M61 70Q67 57 82 54" stroke="#fffef3" strokeWidth="5" fill="none" />
              <PuppyEars ear={paint("ear")} />
            </>
          ) : (
            <>
              <path d="M44 82Q53 50 99 50Q146 49 156 82C171 119 142 132 100 132S28 119 44 82Z" />
              <path d="M58 79Q65 64 81 62" stroke="#fff" strokeWidth="5" fill="none" />
            </>
          )}
          <Face puppy={puppy} action={action} blush={paint("blush")} />
          {(season === "winter" || outfit !== "normal") && (
            <Hat outfit={outfit} puppy={puppy} cloth={cloth} red={paint("red")} />
          )}
          {!puppy && <BunnyBow cloth={cloth} />}
        </g>
        <g transform={puppy ? undefined : mirror}>
          {playing && (
            <g className={styles.prop}>
              <Activity season={season} />
            </g>
          )}
          <g className={styles.outerPaw}>
            <Paw action={action} />
          </g>
          <g className={styles.innerPaw}>
            <Paw action={action} inner />
          </g>
        </g>
      </g>
    </svg>
  );
}
