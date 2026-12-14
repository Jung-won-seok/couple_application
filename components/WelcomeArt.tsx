import type { CSSProperties } from "react";
import type { Celebration } from "../lib/welcome";
import styles from "./WelcomeArt.module.css";

export function Quilt() {
  return (
    <svg className={styles.quilt} viewBox="0 0 244 60" aria-hidden="true">
      <path d="M8 49Q13 2 53 6Q122 11 190 6Q232 4 236 49Q116 64 8 49" fill="#a4afe1" stroke="#675a94" strokeWidth="2"/>
      <path d="M19 43Q22 5 62 10H187Q215 11 225 43Q134 57 19 43" fill="#c1ccf9"/>
      {[45, 85, 125, 165, 205].map(x => (
        <g key={x} transform={"translate("+x+" 33)"}>
          <path d="M0-8L2-3L8-2L3 2L5 8L0 5L-5 8L-3 2L-8-2L-2-3Z" fill="#fff6c8"/>
          <path d="M14-12L18-4L14 4L18 12" stroke="#eff2ff" fill="none" strokeWidth="1.5"/>
        </g>
      ))}
      <path d="M15 12C25-5 68 2 121 5C182 3 209-5 229 11Q233 21 221 20C178 15 76 24 23 19Q13 19 15 12" fill="#fff9f1" stroke="#716498" strokeWidth="2.4" />
    </svg>
  );
}

export function SnowFriend() {
  return (
    <svg className={styles.snowFriend} viewBox="0 0 76 90" aria-hidden="true">
      <ellipse cx="38" cy="82" rx="36" ry="6" fill="#586a9a45"/>
      <g className={styles.snowBase}>
        <ellipse cx="38" cy="62" rx="30" ry="22" fill="#f9fcff" stroke="#8ba2c7" strokeWidth="2.5"/>
        <path d="M14 63Q30 80 64 64Q51 85 25 77Z" fill="#dfeafa"/>
        <circle cx="38" cy="60" r="2.5" fill="#736a97"/>
        <circle cx="38" cy="70" r="2.5" fill="#736a97"/>
      </g>
      <g className={styles.snowHead}>
        <circle cx="38" cy="30" r="21" fill="#fff" stroke="#8ba2c7" strokeWidth="2.5"/>
        <path d="M21 44Q37 49 55 44Q63 48 56 54Q40 58 19 53Q14 49 21 44" fill="#f898aa"/>
        <circle cx="29" cy="29" r="2.5" fill="#3c385c"/><circle cx="47" cy="29" r="2.5" fill="#3c385c"/>
        <path fill="#f18a40" d="M39 31L25 36L39 37Z"/>
        <path d="M21 19Q37 10 55 20Q54 2 38 2Q24 4 21 19" fill="#8f8cdd"/>
      </g>
    </svg>
  );
}

function Gift({ opening }: { opening: boolean }) {
  return (
    <svg className={styles.treat} viewBox="0 0 100 94" aria-hidden="true">
      <ellipse cx="50" cy="86" rx="45" ry="6" fill="#625b8538"/>
      <rect x="16" y="44" width="68" height="42" rx="5" fill="#dc535f" stroke="#994050" strokeWidth="2.7"/>
      <path d="M20 52H78V80H20Z" fill="#f07978"/>
      <path d="M41 45H59V86H41Z" fill="#ffda88"/>
      <g className={opening ? styles.lid : undefined}>
        <path d="M50 38C-2 40 24-4 50 38C74-4 102 38 50 38Z" fill="none" stroke="#ffcc61" strokeWidth="8" />
        <rect x="10" y="31" width="80" height="20" rx="5" fill="#ff8c82" stroke="#994050" strokeWidth="2.5"/>
        <path d="M40 32H60V50H40Z" fill="#fff1b3"/>
      </g>
    </svg>
  );
}

function Cake() {
  return (
    <svg className={styles.treat} viewBox="0 0 100 94" aria-hidden="true">
      <ellipse cx="50" cy="84" rx="47" ry="7" fill="#988cc3"/>
      <ellipse cx="50" cy="80" rx="47" ry="7" fill="#f9f4ff"/>
      <rect x="13" y="41" width="74" height="40" rx="8" fill="#ffb4bf" stroke="#aa6978" strokeWidth="2"/>
      <path d="M14 65H86V72H14Z" fill="#ffecd6"/>
      <path d="M12 41Q12 31 50 31T88 41V51C86 59 80 60 76 52Q69 45 66 57C64 63 53 60 53 51C50 48 43 46 41 56C39 61 29 59 30 54Q27 47 24 53Q15 64 12 52Z" fill="#fffbeb" stroke="#aa6978" strokeWidth="2"/>
      {[28,50,72].map((x,i) => (
        <g key={x} transform={"translate("+x+" "+(i===1?0:5)+")"}>
          <rect x="-3.5" y="17" height="21" width="7" rx="2" fill={i===1?"#c094ec":"#7daded"}/>
          <path className={styles.flame} d="M0 1C2 8 9 9 4 15Q0 19-4 15C-9 8-2 7 0 1" fill="#ffb44e" stroke="#e98948" strokeWidth="1.3"/>
        </g>
      ))}
    </svg>
  );
}

export function CelebrationArt({ events, playing }: { events: Celebration[]; playing: boolean }) {
  const gift = events.some(e => ["christmas","whiteDay","valentine"].includes(e.kind));
  return (
    <div className={styles.party} aria-hidden="true">
      {(["#ffa7be", "#a597f1", "#f6cd83", "#75bdec"] as const).map((color,i) => (
        <svg key={color} className={styles.balloon} viewBox="0 0 44 105" style={{"--i":i} as CSSProperties}>
          <path d="M21 52C33 70 8 85 26 104" stroke="#fff9e2" strokeWidth="1.6" fill="none"/>
          <path d="M20 46L17 56H27L23 46" fill={color}/>
          <path d="M22 51C15 51 2 36 2 21A20 20 0 1 1 42 21Q41 41 22 51" fill={color} stroke="#fff6f488" strokeWidth="1.5"/>
          <path d="M10 21Q10 12 18 9" stroke="#fff9ea" strokeWidth="4" strokeLinecap="round" fill="none"/>
        </svg>
      ))}
      {gift ? <Gift opening={playing}/> : <Cake />}
    </div>
  );
}

export function Fireworks({ festive }: { festive: boolean }) {
  return (
    <div aria-hidden="true" className={styles.scatter}>
      {Array.from({length: festive ? 32 : 18}, (_,i) => (
        <i key={i} style={{
          "--hue": ["#ffabc8", "#fff3a9", "#fff8e5", "#b0cfff", "#f3bcf3"][i%5],
          "--dx": (i%2 ? -1 : 1) * (8 + (i * 13) % 40) + "cqw",
          "--dy": -(13 + (i * 11) % 43) + "cqh",
          "--spin": (i * 151 % 520) + "deg",
          "--delay": (1 + i%6 * .053) + "s",
        } as CSSProperties} />
      ))}
    </div>
  );
}
