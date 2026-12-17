"use client";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { albumProvider } from "../lib/upload";
import { coverUpload } from "../lib/coverUpload";
import {
  albumTransport,
  startTransfer,
  finishTransfer,
  abandonTransfer,
} from "../lib/uploadStorage";
import {
  bucket,
  check,
  configured,
  db,
  loginIds,
  signIn,
  signOut,
  uploadFile,
} from "../lib/db";
import {
  Brand,
  Dialog,
  Field,
  Icon,
  Notice,
  SignedMedia,
  useAction,
} from "./ui";
import { Character } from "./Character";
import { useRoom } from "./room";
import styles from "./Account.module.css";
import { LanguageSwitch, useLocale } from "./Language";
import { DriveConsentSettings, StorageSettings } from "./StorageSettings";
import { useDriveNotice } from "./DriveNotice";

const people = [
  { id: "won", name: "원석", greeting: "wag" },
  { id: "yana", name: "야나", greeting: "ears" },
] as const;
type Person = (typeof people)[number]["id"];

function Sky() {
  return (
    <div className={styles.sky} aria-hidden="true">
      <div className={styles.clouds} />
      <div className={styles.sparkles}>
        <Icon name="spark" size={18} />
        <Icon name="spark" size={12} />
        <Icon name="spark" size={22} />
        <Icon name="spark" size={14} />
      </div>
    </div>
  );
}

export function Gate() {
  const { t } = useLocale();
  const [person, select] = useState<Person | null>(null);
  const [greeting, setGreeting] = useState(true);
  const [visible, setVisible] = useState(false);
  const [focusPin, setFocusPin] = useState(false);
  const [feedback, setFeedback] = useState<"invalid" | "submitted" | null>(
    null,
  );
  const action = useAction();
  const canLogin = configured && !action.busy && person !== null;
  const error =
    feedback === "invalid"
      ? t("숫자 4자리 PIN을 입력해 주세요.","Введи ПИН-код из четырёх цифр.")
      : feedback === "submitted"
        ? action.error
        : "";

  useEffect(() => {
    const timer = setTimeout(() => setGreeting(false), 1600);
    return () => clearTimeout(timer);
  }, [person]);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canLogin) return;
    const password = new FormData(event.currentTarget).get("password");
    if (typeof password !== "string" || !password) return;
    setVisible(false);
    setFeedback("submitted");
    void action.run(() => signIn(person, password));
  }

  return (
    <main className={styles.gate}>
      <Sky />
      <section className={styles.panel} aria-labelledby="welcome">
        <Brand />
        <LanguageSwitch />
        <h1 id="welcome">{t("누가 왔을까요?", "Кто сегодня здесь?")}</h1>
        <form
          onSubmit={submit}
          onChange={() => setFeedback(null)}
          method="post"
          className={styles.login}
        >
          <fieldset className={styles.picker} disabled={action.busy}>
            <legend className={styles.srOnly}>
              {t("내 캐릭터 선택", "Выбери своего персонажа")}
            </legend>
            {people.map(({ id, name, greeting: reaction }) => {
              const selected = person === id;
              const displayName = t(name, id === "won" ? "Вонсок" : "Яна");
              const pose = selected ? "smile" : "idle";
              const hello = selected ? reaction : "wave";
              return (
                <label key={id} className={styles.choice} data-person={id}>
                  <input
                    className={styles.srOnly}
                    type="radio"
                    name="person"
                    value={id}
                    aria-label={displayName}
                    aria-describedby={`login-id-${id}`}
                    checked={selected}
                    required
                    onChange={({ nativeEvent }) => {
                      // Let keyboard users move between radios with the arrow keys.
                      setFocusPin(
                        nativeEvent instanceof MouseEvent &&
                          nativeEvent.detail > 0,
                      );
                      select(id);
                      setGreeting(true);
                      setVisible(false);
                    }}
                  />
                  <span className={styles.portrait}>
                    <span className={styles.check} aria-hidden="true">
                      <svg
                        viewBox="0 0 16 16"
                        width="16"
                        height="16"
                        fill="none"
                      >
                        <path
                          d="m3 8 3.5 3.5L13 5"
                          stroke="currentColor"
                          strokeWidth="2.1"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        />
                      </svg>
                    </span>
                    <span className={styles.figure} aria-hidden="true">
                      <Character person={id} action={greeting ? hello : pose} />
                    </span>
                    <span className={styles.name}>{displayName}</span>
                    <span
                      className={styles.username}
                      id={`login-id-${id}`}
                      lang="en"
                    >
                      {loginIds[id]}
                    </span>
                  </span>
                </label>
              );
            })}
          </fieldset>
          <input
            type="hidden"
            name="username"
            autoComplete="username"
            value={person ? loginIds[person] : ""}
          />
          <div className={styles.password}>
            <Icon name="lock" size={19} />
            <input
              key={person}
              name="password"
              aria-label={t("4자리 PIN", "ПИН-код из четырёх цифр")}
              aria-describedby="pin-format"
              aria-invalid={feedback === "invalid"}
              type={visible ? "text" : "password"}
              placeholder={
                person
                  ? t("숫자 4자리 PIN", "ПИН-код из 4 цифр")
                  : t("캐릭터를 골라 주세요", "Выбери персонажа")
              }
              inputMode="numeric"
              enterKeyHint="go"
              pattern="[0-9]{4}"
              maxLength={4}
              autoFocus={focusPin}
              autoComplete="current-password"
              autoCapitalize="none"
              spellCheck={false}
              onInvalid={(event) => {
                event.preventDefault();
                setFeedback("invalid");
                event.currentTarget.focus();
              }}
              required
              disabled={!canLogin}
            />
            <button
              type="button"
              aria-label={
                visible
                  ? t("PIN 숨기기", "Скрыть ПИН-код")
                  : t("PIN 보기", "Показать ПИН-код")
              }
              disabled={!canLogin}
              onClick={() => setVisible(!visible)}
            >
              <svg
                viewBox="0 0 24 24"
                width="21"
                height="21"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.7"
                strokeLinecap="round"
                aria-hidden="true"
              >
                <path d="M2 12Q12-3 22 12Q12 27 2 12Z" />
                <circle cx="12" cy="12" r="3.3" />
                {visible && <path d="M3.5 3.5 20.5 20.5" />}
              </svg>
            </button>
          </div>
          <span className={styles.srOnly} id="pin-format">
            {t("숫자 4자리 PIN을 입력해 주세요.", "Введи ПИН-код из четырёх цифр.")}
          </span>
          <Notice text={error} />
          <button className={styles.enter} disabled={!canLogin}>
            {action.busy ? t("열고 있어요…", "Входим…") : t("로그인", "Войти")}
            <Icon name="arrow" size={18} />
          </button>
          {!configured && (
            <p className={styles.setup} role="status">
              {t(
                "Supabase 연결 설정을 마치면 로그인할 수 있어요.",
                "Для входа настрой подключение к Supabase.",
              )}
            </p>
          )}
        </form>
      </section>
    </main>
  );
}

export function Locked() {
  const { t } = useLocale();
  const action = useAction();
  return (
    <main className={styles.gate}>
      <Sky />
      <section className={styles.panel}>
        <Brand />
        <h1>{t("공간을 열 수 없어요", "Не удалось войти")}</h1>
        <p>
          {t(
            "이 계정의 커플 프로필이 준비되지 않았어요.",
            "Профиль пары ещё не настроен.",
          )}
        </p>
        <Notice text={action.error} />
        <button
          type="button"
          className={styles.enter}
          disabled={action.busy}
          onClick={() => void action.run(signOut)}
        >
          {t("로그아웃", "Выйти")}
        </button>
      </section>
    </main>
  );
}

export function Settings({storage=false}:{storage?:boolean}) {
  const { t } = useLocale();
  const { space, uid, open, refresh, today, notify } = useRoom();
  const a = useAction();
  const me = space.members.find((m) => m.user_id === uid)!;
  const [dirty, setDirty] = useState(false);
  const provider = albumProvider();
  const sharedPhoto = provider !== "supabase";
  const [hasPhoto, setHasPhoto] = useState(false);
  const drive = useDriveNotice(hasPhoto && provider === "drive");
  const cover = useRef<ReturnType<typeof coverUpload> | null>(null);
  function releaseCover() {
    void cover.current?.dispose();
    cover.current = null;
  }
  useEffect(
    () => () => {
      void cover.current?.dispose(false);
      cover.current = null;
    },
    [uid],
  );
  // A refresh while the form is open shouldn't make an untouched field
  // look like a local edit that overwrites the other device's change.
  const [initial] = useState({
    since: space.couple.start_day,
    birthday: me.birthday,
    nick: me.nickname,
  });
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    void a.run(async () => {
      const nick = String(f.get("nick")).trim();
      if (!nick) throw new Error("내 닉네임을 입력해 주세요.");
      const file = f.get("photo") as File;
      let photo: string | null = null;
      if (file?.size) {
        if (!drive.allowed)
          throw new Error("원본 보관에 동의한 뒤 다시 시도해 주세요.");
        if (sharedPhoto) {
          cover.current ??= coverUpload(
            file,
            space.couple.id,
            uid,
            today,
            albumTransport(uid),
            { startTransfer, finishTransfer, abandonTransfer },
            provider,
          );
          photo = await cover.current.save();
        } else {
          if (
            !file.type.startsWith("image/") &&
            !/\.(heic|heif)$/i.test(file.name)
          )
            throw new Error("커플 사진을 골라 주세요.");
          photo = (await uploadFile(file, space.couple.id, uid)).path;
        }
      }
      const since = String(f.get("since"));
      const birthday = String(f.get("birthday")) || null;
      const change = await db().rpc("save_profile", {
        nick: nick === initial.nick ? me.nickname : nick,
        since_day: since === initial.since ? null : since,
        photo_path: photo,
        birthday_day: birthday,
        change_birthday: birthday !== initial.birthday,
      });
      if (change.error) {
        if (photo && sharedPhoto) {
          await refresh();
          throw new Error(
            t(
              "사진은 공유 앨범에 저장됐어요. 프로필 저장을 확인하지 못했어요. 같은 사진으로 다시 시도해도 앨범에 중복되지 않아요.",
              "Фото уже в общем альбоме. Сохранение профиля не подтверждено. Повтори попытку без повторного выбора фото, копия не появится.",
            ),
          );
        }
        if (photo && change.status >= 400 && change.status < 500)
          await bucket().remove([photo]);
        check(change);
      }
      await refresh();
      notify(t("프로필을 저장했어요.", "Профиль сохранён."));
      open(null);
    });
  }
  return (
    <Dialog
      hasLanguagePicker
      dirty={dirty}
      title={t("커플 프로필", "Профиль пары")}
      onClose={() => {
        if (!a.busy) open(null);
      }}
    >
      <LanguageSwitch />
      {me.slot === 1 && <StorageSettings initialOpen={storage} uid={uid} />}
      {me.slot === 2 && process.env.NEXT_PUBLIC_SAITNAL_STORAGE === "drive" && (
        <DriveConsentSettings uid={uid} />
      )}
      <form onSubmit={submit} className="stack" onChange={() => setDirty(true)}>
        <div className={styles.identity}>
          <Icon name="us" size={18} />
          <span>
            {t("로그인 계정", "Аккаунт")}{" "}
            <strong>{me.slot === 1 ? loginIds.won : loginIds.yana}</strong>
          </span>
        </div>
        {space.couple.cover_path && (
          <SignedMedia
            className="cover-preview"
            path={space.couple.cover_path}
            mime="image/jpeg"
            alt={t("우리 커플 사진", "Наше фото")}
          />
        )}
        <Field label={t("내 닉네임", "Мой ник")}>
          <input
            required
            maxLength={30}
            name="nick"
            defaultValue={initial.nick}
          />
        </Field>
        <Field label={t("내 생일 (선택)", "Мой день рождения (необязательно)")}>
          <input
            type="date"
            name="birthday"
            autoComplete="bday"
            max={today}
            defaultValue={initial.birthday ?? ""}
          />
        </Field>
        <Field
          label={t(
            "사귀기 시작한 날 · 둘이 함께 사용",
            "Дата начала отношений для нас обоих",
          )}
        >
          <input
            type="date"
            name="since"
            required
            max={today}
            defaultValue={initial.since}
          />
        </Field>
        <Field label={t("커플 사진 (선택)", "Общее фото (необязательно)")}>
          {sharedPhoto && (
            <small id="cover-note">
              {t(
                "새 커플 사진을 저장하면 두 사람의 공유 앨범에도 원본이 추가돼요.",
                "При сохранении нового фото пары оригинал также появится в вашем общем альбоме.",
              )}
            </small>
          )}
          <input
            type="file"
            accept="image/*"
            name="photo"
            disabled={a.busy}
            aria-describedby={sharedPhoto ? "cover-note" : undefined}
            onChange={(e) => {
              releaseCover();
              setHasPhoto(!!e.currentTarget.files?.length);
            }}
          />
        </Field>
        {drive.notice}
        <Notice text={a.error} />
        <button
          className="primary"
          disabled={a.busy || !dirty || !drive.allowed}
        >
          {a.busy
            ? t("처리 중…", "Сохранение…")
            : t("프로필 저장", "Сохранить профиль")}
        </button>
        <button
          type="button"
          className="link"
          disabled={a.busy}
          onClick={() => {
            if (
              !dirty ||
              window.confirm(
                t(
                  "프로필 변경을 저장하지 않고 로그아웃할까요?",
                  "Выйти без сохранения изменений?",
                ),
              )
            )
              void a.run(signOut);
          }}
        >
          {t("로그아웃", "Выйти")}
        </button>
      </form>
    </Dialog>
  );
}
