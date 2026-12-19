"use client";
import { useState, type FormEvent, type ReactNode } from "react";
import { goalProgress } from "../lib/ux";
import { check, db } from "../lib/db";
import { webUrl, type Entry, type Song, type Goal } from "../lib/model";
import { useRoom } from "./room";
import { Dialog, Empty, Field, Icon, Notice, type IconName, useAction } from "./ui";
import { PageHead } from "./Views";
import { useLocale } from "./Language";
import { AboutCards } from "./AboutCards";
import { quiz } from "../lib/quiz";
import { Games } from "./Games";
import { StorageNotice } from "./StorageSettings";
import cards from "./AboutCards.module.css";
import styles from "./Everyday.module.css";
export function Together({ children }: { children?: ReactNode }) {
  const { t, lang } = useLocale();
  const [initial, setInitial] = useState<string>();
  const inviteAction = useAction();
  type FeatureId = "games" | "music" | "goals" | "about";
  const features: { id: FeatureId; title: string; icon: IconName; desc: string; panel: ReactNode }[] = [
    {
      id: "games",
      title: t("커플 게임", "Игры для двоих"),
      icon: "cards",
      desc: t("서로의 선택과 마음 알아보기", "Угадывай и сравнивай ответы"),
      panel: <Games initial={initial} />,
    },
    {
      id: "music",
      title: t("함께 듣는 음악", "Наша музыка"),
      icon: "music",
      desc: t("서로에게 추천하는 플레이리스트", "Песни друг для друга"),
      panel: <Music />,
    },
    {
      id: "goals",
      title: t("공동 목표", "Общие цели"),
      icon: "flag",
      desc: t("둘이 함께 쌓아 가는 기록", "Наши шаги к цели"),
      panel: <Goals />,
    },
    {
      id: "about",
      title: t("나에 대해 알아줬으면 해", "Что я хочу рассказать о себе"),
      icon: "book",
      desc: t("좋아하는 것부터 힘들 때 바라는 것까지", "Что я люблю и как меня поддержать"),
      panel: <AboutCards />,
    },
  ];
  const { space, open, uid, refresh } = useRoom(),
    [active, setActive] = useState<FeatureId | null>(null);
  const selected = features.find((feature) => feature.id === active);
  if (selected)
    return (
      <div data-editing="">
        <button
          className="back"
          onClick={() => {
            setInitial(undefined);
            setActive(null);
          }}
        >
          <Icon name="left" size={15} /> {t("우리 메뉴로", "Назад в «Мы»")}
        </button>
        <PageHead title={selected.title} />
        {selected.panel}
      </div>
    );
  return (
    <>
      <PageHead title={t("우리", "Мы")} />
      <button className={"pair-card " + styles.profile} onClick={() => open({ type: "settings" })}>
        <span className="title-sign">
          <Icon name="us" />
        </span>
        <span className={styles.profileText}>
          <strong>{space.members.map((m) => m.nickname).join(" · ")}</strong>
          <small>
            {t("커플 프로필 설정 · 생일 · 로그아웃", "Профиль пары · Дни рождения · Выход")}
          </small>
        </span>
        <Icon name="settings" />
      </button>
      {space.members.some((member) => member.user_id === uid && member.slot === 1) && (
        <StorageNotice key={uid} uid={uid} />
      )}
      {space.invites
        ?.filter(
          (i) =>
            i.author_id !== uid &&
            !space.answers.some((a) => a.question === i.question) &&
            quiz.some((q) => q.id === i.question && q.defaultRandom),
        )
        .map((i) => (
          <section className="stack" key={i.id}>
            <button
              className="secondary"
              onClick={() => {
                setInitial(i.question);
                setActive("games");
              }}
            >
              {t("이 질문 함께 풀기", "Ответить вместе")} ·{" "}
              {quiz.find((q) => q.id === i.question)?.question[lang]}
            </button>
            <button
              className="link"
              disabled={inviteAction.busy}
              onClick={() =>
                void inviteAction.run(async () => {
                  check(await db().from("quiz_invites").delete().eq("id", i.id));
                  await refresh();
                })
              }
            >
              {t("초대 숨기기", "Скрыть приглашение")}
            </button>
          </section>
        ))}
      <Notice text={inviteAction.error} />
      <div className={"feature-grid " + cards.features}>
        {features.map((f) => (
          <button key={f.id} onClick={() => setActive(f.id)}>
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
function AuthorActions({
  table,
  id,
  edit,
}: {
  table: "songs" | "goal_entries";
  id: string;
  edit: () => void;
}) {
  const { uid, refresh } = useRoom(),
    { t } = useLocale(),
    [ask, setAsk] = useState(false),
    action = useAction();
  const label = table === "goal_entries" ? t("기록 취소", "Отменить запись") : t("삭제", "Удалить");
  return (
    <div className="author-actions">
      <button className="link" onClick={edit}>
        {t("수정", "Изменить")}
      </button>
      <button className="link danger" onClick={() => setAsk(true)}>
        {label}
      </button>
      {ask && (
        <Dialog title={label} onClose={() => !action.busy && setAsk(false)}>
          <div className="stack">
            <p>
              {table === "goal_entries"
                ? t(
                    "공동 합계에서 이 기록을 빼요. 변경 이력은 남아요.",
                    "Итог уменьшится на эту сумму. История изменений сохранится.",
                  )
                : t(
                    "두 사람의 목록에서 이 항목을 삭제할까요?",
                    "Удалить из вашего общего списка?",
                  )}
            </p>
            <Notice text={action.error} />
            <button className="secondary" onClick={() => setAsk(false)} disabled={action.busy}>
              {t("돌아가기", "Назад")}
            </button>
            <button
              className="danger"
              disabled={action.busy}
              onClick={() =>
                void action.run(async () => {
                  check(
                    await db()
                      .from(table)
                      .delete()
                      .eq("id", id)
                      .eq("author_id", uid)
                      .select("id")
                      .single(),
                  );
                  setAsk(false);
                  await refresh();
                })
              }
            >
              {label}
            </button>
          </div>
        </Dialog>
      )}
    </div>
  );
}
function Music() {
  const { t } = useLocale();
  const { space, uid, refresh, notify } = useRoom(),
    [current, edit] = useState<Song>(),
    [form, setForm] = useState(false),
    a = useAction();
  function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    void a.run(async () => {
      const url = webUrl(String(f.get("url")));
      const title = String(f.get("title")).trim();
      const artist = String(f.get("artist")).trim();
      if (!title || !artist)
        throw new Error(t("곡 제목과 아티스트를 입력해 주세요.", "Укажи название и исполнителя."));
      if (!url)
        throw new Error(
          t(
            "음악 서비스의 http 또는 https 링크를 입력해 주세요.",
            "Вставь ссылку на музыку с http или https.",
          ),
        );
      const values = { title, artist, url, reason: String(f.get("reason")).trim() };
      const table = db().from("songs");
      check(
        await (
          current
            ? table.update(values).eq("author_id", uid).eq("id", current.id)
            : table.insert({ ...values, couple_id: space.couple.id })
        )
          .select("id")
          .single(),
      );
      await refresh();
      setForm(false);
      notify(t("추천곡을 플레이리스트에 담았어요.", "Песня в плейлисте."));
    });
  }
  return (
    <div className="stack">
      <button
        className="secondary"
        onClick={() => {
          edit(undefined);
          setForm(true);
        }}
      >
        <Icon name="plus" /> {t("추천곡 추가", "Добавить песню")}
      </button>
      {!space.songs.length && (
        <Empty icon="music" title={t("첫 곡을 추천해 보세요", "Предложи первую песню")} />
      )}
      {space.songs.map((s) => (
        <article className="record" key={s.id}>
          <span className="record-icon">
            <Icon name="music" />
          </span>
          <div>
            <small>
              {s.artist} · {t("", "От кого — ")}
              {space.members.find((m) => m.user_id === s.author_id)?.nickname}
              {t(" 추천", "")}
            </small>
            <strong>{s.title}</strong>
            {s.reason && <p>{s.reason}</p>}
            {webUrl(s.url) && (
              <a className="music-link" href={webUrl(s.url)!} target="_blank" rel="noreferrer">
                {t("음악 링크 열기", "Открыть ссылку на песню")} ↗
              </a>
            )}
            {s.author_id === uid && (
              <AuthorActions
                table="songs"
                id={s.id}
                edit={() => {
                  edit(s);
                  setForm(true);
                }}
              />
            )}
          </div>
        </article>
      ))}
      {form && (
        <Dialog
          confirmDiscard
          title={current ? t("추천곡 수정", "Изменить песню") : t("추천곡 추가", "Добавить песню")}
          onClose={() => {
            if (!a.busy) setForm(false);
          }}
        >
          <form className="stack" onSubmit={save}>
            <small>{t("두 사람의 플레이리스트에 표시돼요.", "Песню увидите вы оба.")}</small>
            {[
              [t("곡 제목", "Название песни"), "title"],
              [t("아티스트", "Исполнитель"), "artist"],
              [t("음악 서비스 링크", "Ссылка на песню"), "url"],
              [t("추천 이유 (선택)", "Почему эта песня? (необязательно)"), "reason"],
            ].map(([l, n]) => (
              <Field key={n} label={l}>
                <input
                  name={n}
                  defaultValue={current?.[n as keyof Song]}
                  required={n !== "reason"}
                  type={n === "url" ? "url" : "text"}
                  placeholder={
                    n === "url"
                      ? t("음악 앱에서 복사한 링크", "Скопируй ссылку в приложении")
                      : undefined
                  }
                  autoCapitalize={n === "url" ? "none" : undefined}
                  maxLength={n === "url" ? 2048 : 160}
                />
              </Field>
            ))}
            <Notice text={a.error} />
            <button className="primary" disabled={a.busy}>
              {a.busy
                ? t("저장 중…", "Сохраняем…")
                : current
                  ? t("수정 저장", "Сохранить")
                  : t("플레이리스트에 담기", "Добавить в плейлист")}
            </button>
          </form>
        </Dialog>
      )}
    </div>
  );
}
function Goals() {
  const { locale, t } = useLocale();
  const { space, uid, refresh, notify } = useRoom(),
    [entry, setEntry] = useState<Entry>(),
    [value, setValue] = useState(""),
    [job, setJob] = useState(""),
    a = useAction(),
    [editing, setEditing] = useState<Goal | "new" | null>(null);
  function start(goal: Goal, e?: Entry) {
    setEditing(goal);
    setEntry(e);
    setValue(e ? String(e.amount) : "");
    setJob(crypto.randomUUID());
  }
  const preview =
    editing && editing !== "new"
      ? (space.entries
          .filter((e) => e.goal_id === editing.id && e.id !== entry?.id)
          .reduce((n, e) => n + Math.round(e.amount * 100), 0) +
          Math.round(Number(value) * 100)) /
        100
      : 0;
  function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    void a.run(async () => {
      if (editing === "new") {
        const title = String(f.get("title")).trim();
        const unit = String(f.get("unit")).trim();
        if (!title || !unit)
          throw new Error(
            t("목표 이름과 단위를 입력해 주세요.", "Укажи название цели и единицу измерения."),
          );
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
      } else if (editing) {
        const table = db().from("goal_entries"),
          amount = Number(value);
        const result = entry
          ? await table
              .update({ amount })
              .eq("id", entry.id)
              .eq("author_id", uid)
              .eq("amount", entry.amount)
              .select("id")
              .single()
          : await table.insert({
              id: job,
              couple_id: space.couple.id,
              goal_id: editing.id,
              amount,
            });
        if (!entry && result.error?.code === "23505")
          check(
            await db()
              .from("goal_entries")
              .select("id")
              .eq("id", job)
              .eq("author_id", uid)
              .eq("amount", amount)
              .single(),
          );
        else check(result);
      }
      await refresh();
      setEditing(null);
      notify(
        editing === "new"
          ? t("함께할 목표를 만들었어요.", "Общая цель создана.")
          : t("진행 기록을 추가했어요.", "Прогресс записан."),
      );
    });
  }
  return (
    <div className="stack">
      <button className="secondary" onClick={() => setEditing("new")}>
        <Icon name="plus" /> {t("목표 만들기", "Создать цель")}
      </button>
      {!space.goals.length && (
        <Empty icon="flag" title={t("둘이 함께 이룰 목표를 정해요", "Выберите общую цель")} />
      )}
      {space.goals.map((g) => {
        const entries = space.entries.filter((e) => e.goal_id === g.id);
        const { sum, reached, difference, percent } = goalProgress(entries, g.target);
        return (
          <article className="goal-card" key={g.id}>
            <div className="section-head">
              {g.title.length > 26 ? (
                <details className="goal-title">
                  <summary>{g.title}</summary>
                  <p>{g.title}</p>
                </details>
              ) : (
                <h2>{g.title}</h2>
              )}
              <span className="mini-pill">{percent.toLocaleString(locale)}%</span>
            </div>
            <progress
              aria-label={t(g.title + " 달성률", "Прогресс — " + g.title)}
              max={Number(g.target)}
              value={Math.min(sum, Number(g.target))}
            />
            <p>
              {sum.toLocaleString(locale)} / {Number(g.target).toLocaleString(locale)} {g.unit} ·{" "}
              {reached
                ? difference
                  ? t("초과 ", "Сверх цели ") + difference.toLocaleString(locale)
                  : t("달성", "Цель достигнута")
                : t("남음 ", "Осталось ") + difference.toLocaleString(locale)}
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
                        .reduce((s, e) => s + Math.round(Number(e.amount) * 100), 0) / 100
                    ).toLocaleString(locale) +
                    t("", " ") +
                    g.unit,
                )
                .join(" · ")}
            </small>
            <details>
              <summary>
                {t("기록과 변경 이력", "Записи и изменения")} · {entries.length}
              </summary>
              {entries.map((e) => (
                <div className="entry-row" key={e.id}>
                  <span>
                    {space.members.find((m) => m.user_id === e.author_id)?.nickname} ·{" "}
                    {Number(e.amount).toLocaleString(locale)} {g.unit}
                  </span>
                  {e.author_id === uid && (
                    <AuthorActions table="goal_entries" id={e.id} edit={() => start(g, e)} />
                  )}
                </div>
              ))}
              {space.changes
                ?.filter((c) => c.goal_id === g.id)
                .sort((a, b) => b.changed_at.localeCompare(a.changed_at))
                .map((c) => (
                  <p key={c.id}>
                    {new Date(c.changed_at).toLocaleString(locale, { timeZone: "Asia/Seoul" })} ·{" "}
                    {space.members.find((m) => m.user_id === c.author_id)?.nickname} ·{" "}
                    {Number(c.previous).toLocaleString(locale)} →{" "}
                    {c.replacement == null
                      ? t("취소", "Отменено")
                      : Number(c.replacement).toLocaleString(locale)}
                  </p>
                ))}
            </details>
            <button className="secondary" onClick={() => start(g)}>
              {t("진행 기록 추가", "Записать прогресс")}
            </button>
          </article>
        );
      })}
      {editing && (
        <Dialog
          confirmDiscard
          title={
            editing === "new"
              ? t("공동 목표 만들기", "Создать общую цель")
              : t(editing.title + " 기록", "Прогресс — " + editing.title)
          }
          onClose={() => {
            if (!a.busy) setEditing(null);
          }}
        >
          <form onSubmit={save} className="stack">
            {editing === "new" ? (
              <>
                <Field label={t("목표 이름", "Название цели")}>
                  <input
                    name="title"
                    required
                    maxLength={100}
                    placeholder={t("둘의 여행 저축", "Копим на поездку")}
                  />
                </Field>
                <Field label={t("목표 수치", "К чему стремимся")}>
                  <input
                    type="number"
                    inputMode="decimal"
                    min=".01"
                    step=".01"
                    name="target"
                    required
                  />
                </Field>
                <Field label={t("단위", "Единица измерения")}>
                  <input
                    name="unit"
                    required
                    maxLength={12}
                    placeholder={t("원, 분, 회 등", "Например, ₩, мин, км")}
                  />
                </Field>
              </>
            ) : (
              <>
                <p role="status">
                  {t("저장 후 예상 합계", "После сохранения")} · {preview.toLocaleString(locale)}{" "}
                  {editing.unit}
                </p>
                <Field
                  label={
                    (entry
                      ? t("수정할 수치 (", "Новое значение (")
                      : t("추가할 수치 (", "Сколько добавить (")) +
                    editing.unit +
                    ")"
                  }
                >
                  <input
                    type="number"
                    inputMode="decimal"
                    min=".01"
                    step=".01"
                    name="amount"
                    value={value}
                    onChange={(e) => setValue(e.target.value)}
                    required
                  />
                </Field>
              </>
            )}
            <Notice text={a.error} />
            <button className="primary" disabled={a.busy}>
              {a.busy
                ? t("저장 중…", "Сохраняем…")
                : editing === "new"
                  ? t("목표 만들기", "Создать цель")
                  : entry
                    ? t("수정 저장", "Сохранить")
                    : t("진행 기록 추가", "Записать прогресс")}
            </button>
          </form>
        </Dialog>
      )}
    </div>
  );
}
