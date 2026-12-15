"use client";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { db } from "../lib/db";
import {
  cardHints,
  cardTopics,
  findCards,
  newCard,
  prepareCard,
  readCard,
  type AboutCard,
  type CardDraft,
  type CardLanguage,
  type CardTopic,
} from "../lib/aboutCards";
import { useLocale } from "./Language";
import { useRoom } from "./room";
import { Dialog, Empty, Field, Icon, Notice, useAction } from "./ui";
import styles from "./AboutCards.module.css";

const topics = Object.keys(cardTopics) as CardTopic[];
const languages = { ko: "한국어", ru: "Русский" };
const columns =
  "id,author_id,category,source_lang,title,body,translated_title,translated_body,pinned,revision,updated_at";

// Load private text only while this screen is open. The room's existing
// revision poll also invalidates this view on the other person's device.
async function loadCards(room: string, signal: AbortSignal) {
  const rows: AboutCard[] = [];
  const batch = 200;
  for (;;) {
    const query = db().from("about_cards").select(columns).eq("couple_id", room);
    if (rows.length) query.gt("id", rows[rows.length - 1].id);
    const { data, error } = await query.order("id").limit(batch).abortSignal(signal);
    if (error) throw error;
    rows.push(...(data as AboutCard[]));
    if (data.length < batch) return rows;
  }
}

export function AboutCards() {
  const { t, lang, label } = useLocale();
  const { uid, space, refresh } = useRoom();
  const { id: room, revision } = space.couple;
  const partner = space.members.find((member) => member.user_id !== uid);
  const [mine, setMine] = useState(true);
  const [query, setQuery] = useState("");
  const [topic, setTopic] = useState<CardTopic | "">("");
  const [cards, setCards] = useState<AboutCard[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [editing, setEditing] = useState<AboutCard | "new" | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    setFailed(false);
    loadCards(room, signal).then(
      (rows) => {
        if (!signal.aborted) setCards(rows);
      },
      () => {
        if (!signal.aborted) setFailed(true);
      },
    );
    const retry = () => setAttempt((n) => n + 1);
    window.addEventListener("online", retry);
    return () => {
      controller.abort();
      window.removeEventListener("online", retry);
    };
  }, [room, revision, attempt]);

  function reload() {
    setAttempt((n) => n + 1);
    void refresh();
  }
  function resetFilter() {
    setTopic("");
    setQuery("");
  }
  const author = mine ? uid : (partner?.user_id ?? "");
  const visible = findCards(cards ?? [], author, topic, query);
  const filtered = !!(topic || query.trim());
  const partnerName = partner?.nickname ?? t("상대", "Моя пара");
  return (
    <div className={"stack " + styles.list}>
      <div className={"seg " + styles.tabs} role="group" aria-label={t("작성자", "Автор")}>
        <button aria-pressed={mine} onClick={() => setMine(true)}>
          {t("내가 쓴 글", "Мои записи")}
        </button>
        <button aria-pressed={!mine} onClick={() => setMine(false)}>
          {t(partnerName + "의 글", "Записи · " + partnerName)}
        </button>
      </div>
      {mine && (
        <button className="primary" onClick={() => setEditing("new")} disabled={!cards}>
          <Icon name="plus" /> {t("카드 쓰기", "Написать о себе")}
        </button>
      )}
      <div className={styles.filters}>
        <Field label={t("카테고리", "Категория")}>
          <select
            value={topic}
            onChange={(event) => setTopic(event.target.value as CardTopic | "")}
          >
            <option value="">{label("전체")}</option>
            {topics.map((id) => (
              <option key={id} value={id}>
                {cardTopics[id][lang]}
              </option>
            ))}
          </select>
        </Field>
        <Field label={t("제목·본문 검색", "Поиск по названию и тексту")}>
          <input
            type="search"
            value={query}
            placeholder={t("검색어 입력", "Найти запись")}
            onChange={(event) => setQuery(event.target.value)}
          />
        </Field>
      </div>
      {failed ? (
        <div role="alert">
          <p>{t("최신 카드를 불러오지 못했어요.", "Не удалось обновить записи.")}</p>
          <button className="link" onClick={reload}>
            {label("다시 시도")}
          </button>
        </div>
      ) : !cards ? (
        <p role="status">{t("카드를 불러오는 중…", "Загружаем записи…")}</p>
      ) : (
        !visible.length && (
          <Empty
            icon="book"
            title={
              filtered
                ? t("조건에 맞는 카드가 없어요", "Ничего не нашлось")
                : mine
                  ? t("나에 대해 한 가지 알려 줄까요?", "С чего начнём рассказ о тебе?")
                  : t("아직 상대가 남긴 글이 없어요", "Здесь пока нет записей")
            }
            action={
              filtered && (
                <button className="link" onClick={resetFilter}>
                  {t("필터 초기화", "Сбросить фильтры")}
                </button>
              )
            }
          >
            {mine &&
              !filtered &&
              t(
                "기억해 줬으면 하는 작은 취향부터 적어 보세요.",
                "Напиши о мелочи, которая тебя радует.",
              )}
          </Empty>
        )
      )}
      {visible.map((card) => (
        <CardRow key={card.id} card={card} reload={reload} edit={() => setEditing(card)} />
      ))}
      {editing && (
        <CardEditor
          key={editing === "new" ? "new" : editing.id + "-" + editing.revision}
          existing={editing === "new" ? undefined : editing}
          latest={editing === "new" ? undefined : cards?.find((row) => row.id === editing.id)}
          reopen={setEditing}
          reload={reload}
          onClose={() => setEditing(null)}
          onSave={() => {
            resetFilter();
            setEditing(null);
            reload();
          }}
        />
      )}
    </div>
  );
}

type CardProps = { card: AboutCard; reload: () => void; edit: () => void };
function CardRow({ card, reload, edit }: CardProps) {
  const { uid, notify } = useRoom();
  const { t, locale, lang, label } = useLocale();
  const action = useAction();
  const [expanded, setExpanded] = useState(false);
  const [original, setOriginal] = useState(false);
  const [truncated, setTruncated] = useState(false);
  const bodyRef = useRef<HTMLParagraphElement>(null);
  const canTranslate = card.source_lang !== lang && !!card.translated_body;
  const text = readCard(card, original ? card.source_lang : lang);
  useEffect(() => {
    const body = bodyRef.current;
    if (!body || expanded) return;
    const measure = () => setTruncated(body.scrollHeight > body.clientHeight + 1);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(body);
    return () => observer.disconnect();
  }, [expanded, text.body]);
  const date = new Date(card.updated_at).toLocaleDateString(locale, {
    dateStyle: "medium",
    timeZone: "Asia/Seoul",
  });
  function change(remove: boolean) {
    if (
      remove &&
      !window.confirm(
        t(
          "이 카드를 삭제할까요? 두 사람의 목록에서 모두 사라져요.",
          "Удалить запись? Она исчезнет у вас обоих.",
        ),
      )
    )
      return;
    void action.run(async () => {
      const table = db().from("about_cards");
      const query = remove ? table.delete() : table.update({ pinned: !card.pinned });
      const { data, error } = await query
        .eq("id", card.id)
        .eq("revision", card.revision)
        .select("id")
        .maybeSingle();
      if (error)
        throw new Error(
          t(
            "변경하지 못했어요. 다시 시도해 주세요.",
            "Не удалось сохранить изменения. Попробуй ещё раз.",
          ),
        );
      reload();
      if (!data)
        throw new Error(
          t(
            "카드가 변경됐어요. 최신 내용을 확인해 주세요.",
            "Запись изменилась. Проверь новую версию.",
          ),
        );
      notify(
        remove
          ? t("카드를 삭제했어요.", "Запись удалена.")
          : card.pinned
            ? t("고정을 해제했어요.", "Запись откреплена.")
            : t("상단에 고정했어요.", "Запись закреплена."),
      );
    });
  }
  return (
    <article className={styles.card} data-pinned={card.pinned}>
      <header>
        <span className="mini-pill">{cardTopics[card.category][lang]}</span>
        {card.pinned && <small className={styles.pin}>{t("상단 고정", "Закреплено")}</small>}
        <time dateTime={card.updated_at}>
          {t("수정 ", "Обновлено ")}
          {date}
        </time>
      </header>
      {text.title && <h3 lang={text.titleLang}>{text.title}</h3>}
      <p ref={bodyRef} lang={text.bodyLang} className={expanded ? undefined : styles.preview}>
        {text.body}
      </p>
      {(truncated || canTranslate) && (
        <div className={styles.actions}>
          {truncated && (
            <button
              className="link"
              aria-expanded={expanded}
              onClick={() => setExpanded(!expanded)}
            >
              {expanded ? t("접기", "Свернуть") : t("전체 읽기", "Читать целиком")}
            </button>
          )}
          {canTranslate && (
            <button
              className="link"
              onClick={() => {
                setOriginal(!original);
                setExpanded(true);
              }}
            >
              {original ? t("번역 보기", "Показать перевод") : t("원문 보기", "Показать оригинал")}
            </button>
          )}
        </div>
      )}
      {uid === card.author_id && (
        <div className={styles.ownerActions}>
          <button disabled={action.busy} onClick={() => change(false)}>
            {card.pinned ? t("고정 해제", "Открепить") : t("상단 고정", "Закрепить")}
          </button>
          <button disabled={action.busy} onClick={edit}>
            {label("수정")}
          </button>
          <button disabled={action.busy} onClick={() => change(true)}>
            <Icon name="trash" size={16} /> {label("삭제")}
          </button>
        </div>
      )}
      <Notice text={action.error} />
    </article>
  );
}

type EditorProps = {
  existing?: AboutCard;
  latest?: AboutCard;
  reopen: (card: AboutCard) => void;
  reload: () => void;
  onClose: () => void;
  onSave: () => void;
};
function CardEditor({ existing, latest, reopen, reload, onClose, onSave }: EditorProps) {
  const { t, lang, label } = useLocale();
  const { notify, uid } = useRoom();
  const action = useAction();
  const [draft, setDraft] = useState<CardDraft>(() => existing ?? newCard(lang));
  const [createId] = useState(() => crypto.randomUUID());
  const [withTranslation, setWithTranslation] = useState(!!existing?.translated_body);
  const [dirty, setDirty] = useState(false);
  const conflict = !!existing && existing.revision !== latest?.revision;
  const source = draft.source_lang;
  const other = source === "ko" ? "ru" : "ko";
  const values = prepareCard(
    withTranslation
      ? draft
      : {
          ...draft,
          translated_title: "",
          translated_body: "",
        },
    existing,
  );
  const stale =
    withTranslation &&
    ((!!draft.translated_body.trim() && !values.translated_body) ||
      (!!draft.translated_title.trim() && !!values.translated_body && !values.translated_title));
  function update(changes: Partial<CardDraft>) {
    setDirty(true);
    setDraft((old) => ({ ...old, ...changes }));
  }
  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (conflict) return;
    void action.run(async () => {
      if (!values.body) throw new Error(t("본문을 입력해 주세요.", "Напиши текст записи."));
      if (withTranslation && !draft.translated_body.trim() && draft.translated_title.trim())
        throw new Error(t("번역한 본문을 입력해 주세요.", "Добавь перевод текста."));
      const table = db().from("about_cards");
      const query = existing
        ? table.update(values).eq("id", existing.id).eq("revision", existing.revision)
        : table.insert({ ...values, id: createId });
      const { data, error } = await query.select("id").maybeSingle();
      if (!existing && error?.code === "23505") {
        // Reusing the draft ID after a lost response must not create two cards.
        const previous = await db()
          .from("about_cards")
          .select(columns)
          .eq("id", createId)
          .eq("author_id", uid)
          .maybeSingle();
        const row = previous.data as AboutCard | null;
        if (
          !row ||
          (Object.keys(values) as (keyof CardDraft)[]).some((key) => row[key] !== values[key])
        ) {
          reload();
          throw new Error(
            t(
              "이미 저장된 카드가 있어요. 목록에서 확인해 주세요.",
              "Эта запись уже есть. Проверь её в списке.",
            ),
          );
        }
      } else if (error) {
        throw new Error(
          t(
            "저장하지 못했어요. 다시 시도해 주세요.",
            "Не удалось сохранить запись. Попробуй ещё раз.",
          ),
        );
      } else if (!data) {
        reload();
        throw new Error(
          t("다른 기기에서 카드가 변경됐어요.", "Запись изменилась на другом устройстве."),
        );
      }
      onSave();
      notify(t("카드를 저장했어요.", "Запись сохранена."));
    });
  }
  return (
    <Dialog
      title={existing ? t("카드 수정", "Изменить запись") : t("카드 쓰기", "Новая запись")}
      dirty={dirty}
      onClose={() => {
        if (!action.busy) onClose();
      }}
    >
      <form onSubmit={save}>
        <fieldset className="stack" disabled={action.busy}>
          <p className="info">
            <Icon name="us" size={16} />{" "}
            {t(
              "저장하면 상대가 바로 읽을 수 있어요",
              "Как только ты сохранишь запись, её увидит твоя половинка.",
            )}
          </p>
          <Field label={t("카테고리", "Категория")}>
            <select
              value={draft.category}
              onChange={(event) => update({ category: event.target.value as CardTopic })}
            >
              {topics.map((id) => (
                <option key={id} value={id}>
                  {cardTopics[id][lang]}
                </option>
              ))}
            </select>
          </Field>
          <Field label={t("원문 언어", "Язык оригинала")}>
            <select
              value={source}
              onChange={(event) => update({ source_lang: event.target.value as CardLanguage })}
            >
              <option value="ko">한국어</option>
              <option value="ru">Русский</option>
            </select>
          </Field>
          <Field label={t("제목 (선택)", "Название (необязательно)")}>
            <input
              lang={source}
              value={draft.title}
              maxLength={100}
              onChange={(event) => update({ title: event.target.value })}
            />
          </Field>
          <details className={styles.hints}>
            <summary>{t("글쓰기 힌트", "Идеи для записи")}</summary>
            {cardHints.map((hint) => (
              <button
                key={hint.ko}
                lang={source}
                type="button"
                disabled={action.busy || draft.body.length + hint[source].length + 1 > 1200}
                onClick={() =>
                  update({ body: [draft.body, hint[source]].filter(Boolean).join("\n") })
                }
              >
                <Icon name="plus" size={15} /> {hint[source]}
              </button>
            ))}
          </details>
          <Field label={t("본문", "Текст")}>
            <textarea
              required
              rows={5}
              maxLength={1200}
              lang={source}
              value={draft.body}
              onChange={(event) => update({ body: event.target.value })}
            />
          </Field>
          <label className="check">
            <input
              type="checkbox"
              checked={withTranslation}
              onChange={(event) => {
                setDirty(true);
                setWithTranslation(event.target.checked);
              }}
            />
            {t("직접 번역 추가", "Добавить свой перевод")} · {languages[other]}
          </label>
          {withTranslation && (
            <>
              <Field label={t("번역 제목 (선택)", "Перевод названия (необязательно)")}>
                <input
                  lang={other}
                  value={draft.translated_title}
                  maxLength={100}
                  onChange={(event) => update({ translated_title: event.target.value })}
                />
              </Field>
              <Field label={t("번역 본문", "Перевод текста")}>
                <textarea
                  lang={other}
                  rows={4}
                  value={draft.translated_body}
                  maxLength={1200}
                  onChange={(event) => update({ translated_body: event.target.value })}
                />
              </Field>
            </>
          )}
          {stale && (
            <p className="info" role="status">
              {t(
                "원문을 바꿨어요. 바뀐 부분의 번역을 고치지 않으면 저장할 때 이전 번역이 삭제돼요.",
                "Оригинал изменился. При сохранении старый перевод изменённой части удалится, если его не обновить.",
              )}
            </p>
          )}
          {existing?.translated_body && (!withTranslation || !draft.translated_body.trim()) && (
            <p className="info" role="status">
              {t("저장하면 기존 번역이 삭제돼요.", "При сохранении перевод удалится.")}
            </p>
          )}
          <label className="check">
            <input
              type="checkbox"
              checked={draft.pinned}
              onChange={(event) => update({ pinned: event.target.checked })}
            />
            {t("상단에 고정", "Закрепить вверху")}
          </label>
          {conflict && (
            <div role="alert">
              <p>
                {latest
                  ? t(
                      "다른 기기에서 수정했어요. 작성한 내용을 복사한 뒤 최신 카드를 열어 주세요.",
                      "Запись уже изменилась. Скопируй свой текст и открой последнюю версию.",
                    )
                  : t(
                      "다른 기기에서 삭제했어요. 필요한 내용을 복사한 뒤 닫아 주세요.",
                      "Запись удалена на другом устройстве. Скопируй нужный текст перед закрытием.",
                    )}
              </p>
              {latest && (
                <button
                  type="button"
                  className="link"
                  onClick={() => {
                    if (
                      !dirty ||
                      window.confirm(
                        t(
                          "작성 중인 내용을 버리고 최신 카드를 열까요?",
                          "Отменить свои правки и открыть последнюю версию?",
                        ),
                      )
                    )
                      reopen(latest);
                  }}
                >
                  {t("최신 카드 열기", "Открыть последнюю версию")}
                </button>
              )}
            </div>
          )}
          {!conflict && <Notice text={action.error} />}
          <button className="primary" disabled={action.busy || conflict}>
            {action.busy
              ? label("저장 중…")
              : action.error
                ? t("다시 저장", "Сохранить ещё раз")
                : t("저장", "Сохранить")}
          </button>
        </fieldset>
      </form>
    </Dialog>
  );
}
