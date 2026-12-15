"use client";
import { useState, type FormEvent, type ReactNode } from "react";
import { check, db } from "../lib/db";
import { questions, webUrl, type Goal } from "../lib/model";
import { useRoom } from "./room";
import {
  Dialog,
  Empty,
  Field,
  Icon,
  Notice,
  type IconName,
  useAction,
} from "./ui";
import { PageHead } from "./Views";
import styles from "./Everyday.module.css";
const features: { title: string; icon: IconName; desc: string }[] = [
  { title: "위시리스트", icon: "gift", desc: "공유 목록과 비공개 선물 메모" },
  { title: "커플 게임", icon: "cards", desc: "서로의 선택과 마음 알아보기" },
  {
    title: "함께 듣는 음악",
    icon: "music",
    desc: "서로에게 추천하는 플레이리스트",
  },
  { title: "공동 목표", icon: "flag", desc: "둘이 함께 쌓아 가는 기록" },
];
export function Together({ children }: { children?: ReactNode }) {
  const { space, open } = useRoom(),
    [active, setActive] = useState<number | null>(null);
  if (active !== null)
    return (
      <div data-editing="">
        <button className="back" onClick={() => setActive(null)}>
          <Icon name="left" size={15} /> 우리 메뉴로
        </button>
        <PageHead title={features[active].title} />
        {active === 0 ? (
          <Wishes />
        ) : active === 1 ? (
          <Games />
        ) : active === 2 ? (
          <Music />
        ) : (
          <Goals />
        )}
      </div>
    );
  return (
    <>
      <PageHead title="우리" />
      <button
        className={"pair-card " + styles.profile}
        onClick={() => open({ type: "settings" })}
      >
        <span className="title-sign">
          <Icon name="us" />
        </span>
        <span className={styles.profileText}>
          <strong>{space.members.map((m) => m.nickname).join(" · ")}</strong>
          <small>커플 프로필 설정 · 생일 · 로그아웃</small>
        </span>
        <Icon name="settings" />
      </button>
      <div className="feature-grid">
        {features.map((f, i) => (
          <button key={f.title} onClick={() => setActive(i)}>
            <span className="feature-icon">
              <Icon name={f.icon} size={23} />
            </span>
            <strong>{f.title}</strong>
            <small>{f.desc}</small>
            <Icon name="right" size={16} />
          </button>
        ))}
      </div>
      {children}
    </>
  );
}
function Wishes() {
  const { space, uid, refresh, notify } = useRoom(),
    [view, setView] = useState("공유 목록"),
    [form, setForm] = useState(false);
  const a = useAction(),
    privateList = view === "비공개 메모";
  function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    void a.run(async () => {
      const title = String(f.get("title")).trim();
      if (!title) throw new Error("저장할 내용을 입력해 주세요.");
      check(
        await db()
          .from("wishes")
          .insert({
            couple_id: space.couple.id,
            private: privateList,
            kind: privateList ? "깜짝 선물" : f.get("kind"),
            title,
          }),
      );
      await refresh();
      setForm(false);
      notify(privateList ? "나만 보는 메모를 저장했어요." : "공유 목록에 추가했어요.");
    });
  }
  const items = space.wishes.filter(
    (w) => w.private === privateList && (!w.private || w.author_id === uid),
  );
  return (
    <div className="stack">
      <div className="seg">
        {["공유 목록", "비공개 메모"].map((x) => (
          <button key={x} aria-pressed={view === x} onClick={() => setView(x)}>
            {x}
          </button>
        ))}
      </div>
      <button className="secondary" onClick={() => setForm(true)}>
        <Icon name="plus" />
        {privateList ? "깜짝 선물 메모" : "위시 추가"}
      </button>
      {items.map((w) => (
        <article className="record" key={w.id}>
          <span className="record-icon">
            <Icon name={w.private ? "lock" : "gift"} />
          </span>
          <div>
            <small>
              {w.kind} ·{" "}
              {w.author_id === uid
                ? "나"
                : space.members.find((m) => m.user_id === w.author_id)
                    ?.nickname}
            </small>
            <strong>{w.title}</strong>
          </div>
        </article>
      ))}
      {!items.length && (
        <Empty
          icon={privateList ? "lock" : "gift"}
          title={
            privateList ? "나만 보는 선물 메모" : "함께 나눌 위시를 담아 보세요"
          }
        />
      )}
      {form && (
        <Dialog
          confirmDiscard
          title={privateList ? "깜짝 선물 메모" : "위시 추가"}
          onClose={() => {
            if (!a.busy) setForm(false);
          }}
        >
          <form className="stack" onSubmit={save}>
            <p className="info">
              <Icon name={privateList ? "lock" : "us"} size={16} />{" "}
              {privateList ? "나만 볼 수 있는 메모예요." : "두 사람의 공유 목록에 표시돼요."}
            </p>
            {!privateList && (
              <Field label="종류">
                <select name="kind">
                  <option>좋아하는 것</option>
                  <option>받고 싶은 선물</option>
                </select>
              </Field>
            )}
            <Field label={privateList ? "나만 볼 내용" : "위시"}>
              <input name="title" required maxLength={160} />
            </Field>
            <Notice text={a.error} />
            <button className="primary" disabled={a.busy}>
              {a.busy ? "저장 중…" : privateList ? "비공개로 저장" : "공유 목록에 저장"}
            </button>
          </form>
        </Dialog>
      )}
    </div>
  );
}
function Games() {
  const { space, uid, refresh, notify } = useRoom(),
    a = useAction(),
    [selected, setSelected] = useState(0),
    [drafts, setDrafts] = useState<Record<string, string>>({});
  const q = questions[selected],
    answers = space.answers.filter((r) => r.question === q.id),
    mine = answers.find((r) => r.author_id === uid);
  const answered = new Set(
    space.answers.filter((r) => r.author_id === uid).map((r) => r.question),
  );
  const unanswered = questions.findIndex((question) => !answered.has(question.id));
  function answer(value: string) {
    setDrafts((values) => ({ ...values, [q.id]: value }));
  }
  function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    void a.run(async () => {
      const body = String(f.get("answer") || "").trim();
      if (!body) throw new Error("답변을 입력해 주세요.");
      check(
        await db()
          .from("answers")
          .insert({ couple_id: space.couple.id, question: q.id, body }),
      );
      await refresh();
      notify("내 답변을 저장했어요.");
    });
  }
  return (
    <div className="stack">
      <Field label={`질문 선택 · 내가 답한 질문 ${answered.size}/${questions.length}`}>
        <select
          value={selected}
          disabled={a.busy}
          onChange={(e) => setSelected(Number(e.target.value))}
        >
          {questions.map((x, i) => (
            <option key={x.id} value={i}>
              {answered.has(x.id) ? "✓ " : ""}{i + 1}. {x.text}
            </option>
          ))}
        </select>
      </Field>
      <article className="question-card">
        <span className="mini-pill">
          {q.choices.length ? "밸런스 게임" : "서로 알아가기"}
        </span>
        <h2>{q.text}</h2>
        {!mine ? (
          <form key={q.id} className="stack" onSubmit={save}>
            {q.choices.length ? (
              q.choices.map((x) => (
                <label key={x} className="option">
                  <input
                    type="radio"
                    name="answer"
                    value={x}
                    checked={drafts[q.id] === x}
                    disabled={a.busy}
                    onChange={() => answer(x)}
                    required
                  />
                  {x}
                </label>
              ))
            ) : (
              <Field label="내 답변">
                <textarea
                  name="answer"
                  required
                  maxLength={240}
                  value={drafts[q.id] ?? ""}
                  disabled={a.busy}
                  onChange={(e) => answer(e.target.value)}
                />
              </Field>
            )}
            <small>둘 다 답하면 공개돼요. 확정한 답변은 바꿀 수 없어요.</small>
            <button className="primary" disabled={a.busy}>
              {a.busy ? "저장 중…" : "내 답변 확정"}
            </button>
          </form>
        ) : (
          <div className="stack">
            {answers.map((ans) => (
              <div className="answer" key={ans.id}>
                <small>
                  {
                    space.members.find((m) => m.user_id === ans.author_id)
                      ?.nickname
                  }
                </small>
                <strong>{ans.body}</strong>
              </div>
            ))}
            {answers.length < 2 && (
              <p className="muted">
                <Icon name="lock" size={15} /> 상대가 답하면 둘의 답이 함께
                열려요.
              </p>
            )}
            {unanswered >= 0 && (
              <button className="secondary" onClick={() => setSelected(unanswered)}>
                남은 질문에 답하기 <Icon name="arrow" size={16} />
              </button>
            )}
          </div>
        )}
        <Notice text={a.error} />
      </article>
    </div>
  );
}
function Music() {
  const { space, refresh, notify } = useRoom(),
    [form, setForm] = useState(false),
    a = useAction();
  function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    void a.run(async () => {
      const url = webUrl(String(f.get("url")));
      const title = String(f.get("title")).trim();
      const artist = String(f.get("artist")).trim();
      if (!title || !artist) throw new Error("곡 제목과 아티스트를 입력해 주세요.");
      if (!url)
        throw new Error("음악 서비스의 http 또는 https 링크를 입력해 주세요.");
      check(
        await db()
          .from("songs")
          .insert({
            couple_id: space.couple.id,
            title,
            artist,
            url,
            reason: String(f.get("reason")).trim(),
          }),
      );
      await refresh();
      setForm(false);
      notify("추천곡을 플레이리스트에 담았어요.");
    });
  }
  return (
    <div className="stack">
      <button className="secondary" onClick={() => setForm(true)}>
        <Icon name="plus" /> 추천곡 추가
      </button>
      {!space.songs.length && (
        <Empty icon="music" title="첫 곡을 추천해 보세요" />
      )}
      {space.songs.map((s) => (
        <article className="record" key={s.id}>
          <span className="record-icon">
            <Icon name="music" />
          </span>
          <div>
            <small>
              {s.artist} ·{" "}
              {space.members.find((m) => m.user_id === s.author_id)?.nickname}{" "}
              추천
            </small>
            <strong>{s.title}</strong>
            {s.reason && <p>{s.reason}</p>}
            {webUrl(s.url) && (
              <a href={webUrl(s.url)!} target="_blank" rel="noreferrer">
                음악 서비스에서 듣기 ↗
              </a>
            )}
          </div>
        </article>
      ))}
      {form && (
        <Dialog
          confirmDiscard
          title="추천곡 추가"
          onClose={() => {
            if (!a.busy) setForm(false);
          }}
        >
          <form className="stack" onSubmit={save}>
            {[
              ["곡 제목", "title"],
              ["아티스트", "artist"],
              ["음악 서비스 링크", "url"],
              ["추천 이유 (선택)", "reason"],
            ].map(([l, n]) => (
              <Field key={n} label={l}>
                <input
                  name={n}
                  required={n !== "reason"}
                  type={n === "url" ? "url" : "text"}
                  placeholder={n === "url" ? "음악 앱에서 복사한 링크" : undefined}
                  autoCapitalize={n === "url" ? "none" : undefined}
                  maxLength={n === "url" ? 2048 : 160}
                />
              </Field>
            ))}
            <Notice text={a.error} />
            <button className="primary" disabled={a.busy}>
              {a.busy ? "저장 중…" : "플레이리스트에 담기"}
            </button>
          </form>
        </Dialog>
      )}
    </div>
  );
}
function Goals() {
  const { space, refresh, notify } = useRoom(),
    a = useAction(),
    [editing, setEditing] = useState<Goal | "new" | null>(null);
  function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    void a.run(async () => {
      if (editing === "new") {
        const title = String(f.get("title")).trim();
        const unit = String(f.get("unit")).trim();
        if (!title || !unit) throw new Error("목표 이름과 단위를 입력해 주세요.");
        check(
          await db()
            .from("goals")
            .insert({
              couple_id: space.couple.id,
              title,
              target: Number(f.get("target")),
              unit,
            }),
        );
      } else if (editing)
        check(
          await db()
            .from("goal_entries")
            .insert({
              couple_id: space.couple.id,
              goal_id: editing.id,
              amount: Number(f.get("amount")),
            }),
        );
      await refresh();
      setEditing(null);
      notify(editing === "new" ? "함께할 목표를 만들었어요." : "진행 기록을 추가했어요.");
    });
  }
  return (
    <div className="stack">
      <button className="secondary" onClick={() => setEditing("new")}>
        <Icon name="plus" /> 목표 만들기
      </button>
      {!space.goals.length && (
        <Empty icon="flag" title="둘이 함께 이룰 목표를 정해요" />
      )}
      {space.goals.map((g) => {
        const entries = space.entries.filter((e) => e.goal_id === g.id);
        const sum =
          entries.reduce((s, e) => s + Math.round(Number(e.amount) * 100), 0) /
          100;
        const percent = Math.round((sum / Number(g.target)) * 100);
        return (
          <article className="goal-card" key={g.id}>
            <div className="section-head">
              <h2>{g.title}</h2>
              <span className="mini-pill">{percent}%</span>
            </div>
            <progress
              aria-label={g.title + " 달성률"}
              max={Number(g.target)}
              value={Math.min(sum, Number(g.target))}
            />
            <p>
              {sum.toLocaleString()} / {Number(g.target).toLocaleString()}{" "}
              {g.unit}
            </p>
            <small>
              {space.members
                .map(
                  (m) =>
                    m.nickname +
                    " " +
                    (
                      entries
                        .filter((e) => e.author_id === m.user_id)
                        .reduce(
                          (s, e) => s + Math.round(Number(e.amount) * 100),
                          0,
                        ) / 100
                    ).toLocaleString() +
                    g.unit,
                )
                .join(" · ")}
            </small>
            <button className="secondary" onClick={() => setEditing(g)}>
              진행 기록 추가
            </button>
          </article>
        );
      })}
      {editing && (
        <Dialog
          confirmDiscard
          title={
            editing === "new" ? "공동 목표 만들기" : editing.title + " 기록"
          }
          onClose={() => {
            if (!a.busy) setEditing(null);
          }}
        >
          <form onSubmit={save} className="stack">
            {editing === "new" ? (
              <>
                <Field label="목표 이름">
                  <input
                    name="title"
                    required
                    maxLength={100}
                    placeholder="둘의 여행 저축"
                  />
                </Field>
                <Field label="목표 수치">
                  <input
                    type="number"
                    inputMode="decimal"
                    min=".01"
                    step=".01"
                    name="target"
                    required
                  />
                </Field>
                <Field label="단위">
                  <input
                    name="unit"
                    required
                    maxLength={12}
                    placeholder="원, 분, 회 등"
                  />
                </Field>
              </>
            ) : (
              <Field label={"추가할 수치 (" + editing.unit + ")"}>
                <input
                  type="number"
                  inputMode="decimal"
                  min=".01"
                  step=".01"
                  name="amount"
                  required
                />
              </Field>
            )}
            <Notice text={a.error} />
            <button className="primary" disabled={a.busy}>
              {a.busy ? "저장 중…" : editing === "new" ? "목표 만들기" : "진행 기록 추가"}
            </button>
          </form>
        </Dialog>
      )}
    </div>
  );
}
