"use client";
import { useState, type FormEvent, type ReactNode } from "react";
import { check, db } from "../lib/db";
import { webUrl, type Goal } from "../lib/model";
import { useRoom } from "./room";
import { Dialog, Empty, Field, Icon, Notice, type IconName, useAction } from "./ui";
import { PageHead } from "./Views";
import { useLocale } from "./Language";
import { AboutCards } from "./AboutCards";
import { Games } from "./Games";
import cards from "./AboutCards.module.css";
import styles from "./Everyday.module.css";
export function Together({ children }: { children?: ReactNode }) {
  const { t } = useLocale();
  const features: { title: string; icon: IconName; desc: string; panel: ReactNode }[] = [
    {
      title: t("위시리스트", "Желания"),
      icon: "gift",
      desc: t("공유 목록과 비공개 선물 메모", "Общий список и тайные идеи подарков"),
      panel: <Wishes />,
    },
    {
      title: t("커플 게임", "Игры для двоих"),
      icon: "cards",
      desc: t("서로의 선택과 마음 알아보기", "Угадывай и сравнивай ответы"),
      panel: <Games />,
    },
    {
      title: t("함께 듣는 음악", "Наша музыка"),
      icon: "music",
      desc: t("서로에게 추천하는 플레이리스트", "Песни друг для друга"),
      panel: <Music />,
    },
    {
      title: t("공동 목표", "Общие цели"),
      icon: "flag",
      desc: t("둘이 함께 쌓아 가는 기록", "Наши шаги к цели"),
      panel: <Goals />,
    },
    {
      title: t("나에 대해 알아줬으면 해", "Что я хочу рассказать о себе"),
      icon: "book",
      desc: t("좋아하는 것부터 힘들 때 바라는 것까지", "Что я люблю и как меня поддержать"),
      panel: <AboutCards />,
    },
  ];
  const { space, open } = useRoom(),
    [active, setActive] = useState<number | null>(null);
  if (active !== null)
    return (
      <div data-editing="">
        <button className="back" onClick={() => setActive(null)}>
          <Icon name="left" size={15} /> {t("우리 메뉴로", "Назад в «Мы»")}
        </button>
        <PageHead title={features[active].title} />
        {features[active].panel}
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
      <div className={"feature-grid " + cards.features}>
        {features.map((f, i) => (
          <button key={f.icon} onClick={() => setActive(i)}>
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
  const { t } = useLocale();
  const wishLabels: Record<string, string> = {
    "좋아하는 것": t("좋아하는 것", "Что я люблю"),
    "받고 싶은 선물": t("받고 싶은 선물", "Что я хочу в подарок"),
    "깜짝 선물": t("깜짝 선물", "Сюрприз"),
  };
  const { space, uid, refresh, notify } = useRoom(),
    [privateList, setPrivateList] = useState(false),
    [form, setForm] = useState(false);
  const a = useAction();
  const heading = privateList
    ? t("깜짝 선물 메모", "Идея для сюрприза")
    : t("위시 추가", "Добавить желание");
  function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    void a.run(async () => {
      const title = String(f.get("title")).trim();
      if (!title)
        throw new Error(t("저장할 내용을 입력해 주세요.", "Напиши, что хочешь сохранить."));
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
      notify(
        privateList
          ? t("나만 보는 메모를 저장했어요.", "Личная заметка сохранена.")
          : t("공유 목록에 추가했어요.", "Желание в общем списке."),
      );
    });
  }
  const items = space.wishes.filter(
    (w) => w.private === privateList && (!w.private || w.author_id === uid),
  );
  return (
    <div className="stack">
      <div className="seg">
        <button aria-pressed={!privateList} onClick={() => setPrivateList(false)}>
          {t("공유 목록", "Общий список")}
        </button>
        <button aria-pressed={privateList} onClick={() => setPrivateList(true)}>
          {t("비공개 메모", "Личные заметки")}
        </button>
      </div>
      <button className="secondary" onClick={() => setForm(true)}>
        <Icon name="plus" />
        {heading}
      </button>
      {items.map((w) => (
        <article className="record" key={w.id}>
          <span className="record-icon">
            <Icon name={w.private ? "lock" : "gift"} />
          </span>
          <div>
            <small>
              {wishLabels[w.kind] ?? w.kind} ·{" "}
              {w.author_id === uid
                ? t("나", "Я")
                : space.members.find((m) => m.user_id === w.author_id)?.nickname}
            </small>
            <strong>{w.title}</strong>
          </div>
        </article>
      ))}
      {!items.length && (
        <Empty
          icon={privateList ? "lock" : "gift"}
          title={
            privateList
              ? t("나만 보는 선물 메모", "Идеи подарков только для тебя")
              : t("함께 나눌 위시를 담아 보세요", "Поделись своим желанием")
          }
        />
      )}
      {form && (
        <Dialog
          confirmDiscard
          title={heading}
          onClose={() => {
            if (!a.busy) setForm(false);
          }}
        >
          <form className="stack" onSubmit={save}>
            <p className="info">
              <Icon name={privateList ? "lock" : "us"} size={16} />{" "}
              {privateList
                ? t("나만 볼 수 있는 메모예요.", "Эту заметку видишь только ты.")
                : t("두 사람의 공유 목록에 표시돼요.", "Желание увидите вы оба.")}
            </p>
            {!privateList && (
              <Field label={t("종류", "Категория")}>
                <select name="kind">
                  <option value="좋아하는 것">{wishLabels["좋아하는 것"]}</option>
                  <option value="받고 싶은 선물">{wishLabels["받고 싶은 선물"]}</option>
                </select>
              </Field>
            )}
            <Field label={privateList ? t("나만 볼 내용", "Личная заметка") : t("위시", "Желание")}>
              <input name="title" required maxLength={160} />
            </Field>
            <Notice text={a.error} />
            <button className="primary" disabled={a.busy}>
              {a.busy
                ? t("저장 중…", "Сохраняем…")
                : privateList
                  ? t("비공개로 저장", "Сохранить только для меня")
                  : t("공유 목록에 저장", "В общий список")}
            </button>
          </form>
        </Dialog>
      )}
    </div>
  );
}
function Music() {
  const { t } = useLocale();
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
      if (!title || !artist)
        throw new Error(t("곡 제목과 아티스트를 입력해 주세요.", "Укажи название и исполнителя."));
      if (!url)
        throw new Error(
          t(
            "음악 서비스의 http 또는 https 링크를 입력해 주세요.",
            "Вставь ссылку на музыку с http или https.",
          ),
        );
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
      notify(t("추천곡을 플레이리스트에 담았어요.", "Песня в плейлисте."));
    });
  }
  return (
    <div className="stack">
      <button className="secondary" onClick={() => setForm(true)}>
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
              <a href={webUrl(s.url)!} target="_blank" rel="noreferrer">
                {t("음악 서비스에서 듣기", "Слушать в приложении")} ↗
              </a>
            )}
          </div>
        </article>
      ))}
      {form && (
        <Dialog
          confirmDiscard
          title={t("추천곡 추가", "Добавить песню")}
          onClose={() => {
            if (!a.busy) setForm(false);
          }}
        >
          <form className="stack" onSubmit={save}>
            {[
              [t("곡 제목", "Название песни"), "title"],
              [t("아티스트", "Исполнитель"), "artist"],
              [t("음악 서비스 링크", "Ссылка на песню"), "url"],
              [t("추천 이유 (선택)", "Почему эта песня? (необязательно)"), "reason"],
            ].map(([l, n]) => (
              <Field key={n} label={l}>
                <input
                  name={n}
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
        const sum = entries.reduce((s, e) => s + Math.round(Number(e.amount) * 100), 0) / 100;
        const percent = Math.round((sum / Number(g.target)) * 100);
        return (
          <article className="goal-card" key={g.id}>
            <div className="section-head">
              <h2>{g.title}</h2>
              <span className="mini-pill">{percent}%</span>
            </div>
            <progress
              aria-label={t(g.title + " 달성률", "Прогресс — " + g.title)}
              max={Number(g.target)}
              value={Math.min(sum, Number(g.target))}
            />
            <p>
              {sum.toLocaleString(locale)} / {Number(g.target).toLocaleString(locale)} {g.unit}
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
            <button className="secondary" onClick={() => setEditing(g)}>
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
              <Field label={t("추가할 수치 (", "Сколько добавить (") + editing.unit + ")"}>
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
              {a.busy
                ? t("저장 중…", "Сохраняем…")
                : editing === "new"
                  ? t("목표 만들기", "Создать цель")
                  : t("진행 기록 추가", "Записать прогресс")}
            </button>
          </form>
        </Dialog>
      )}
    </div>
  );
}
