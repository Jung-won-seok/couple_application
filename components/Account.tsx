"use client";
import { useState, type FormEvent } from "react";
import { check, configured, db, uploadFile, bucket, signOut } from "../lib/db";
import { koreaDay, pretty } from "../lib/calendar";
import {
  Art,
  Brand,
  Dialog,
  Field,
  Icon,
  Notice,
  SignedMedia,
  useAction,
} from "./ui";
import { useRoom } from "./room";
export function Gate({ invite }: { invite: string }) {
  const [signup, setSignup] = useState(false),
    [sent, setSent] = useState(false);
  const a = useAction();
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    void a.run(async () => {
      const email = String(form.get("email")).trim(),
        password = String(form.get("password"));
      if (signup) {
        const redirect = new URL("/", window.location.origin);
        if (invite) redirect.searchParams.set("invite", invite);
        const data = check(
          await db().auth.signUp({
            email,
            password,
            options: { emailRedirectTo: redirect.href },
          }),
        );
        if (!data.session) setSent(true);
      } else check(await db().auth.signInWithPassword({ email, password }));
    });
  }
  return (
    <main className="entrance">
      <header className="entry-head">
        <Brand />
      </header>
      <div className="gate-layout">
        <section className="gate-cover">
          <div className="cover-caption">
            <Icon name="book" /> 커플 다이어리
          </div>
          <Art />
          <div className="gate-heading">
            <h1>
              둘이 모은
              <br />
              <em>날들.</em>
            </h1>
            <p>가고 싶은 곳부터 함께한 순간까지.</p>
          </div>
        </section>
        <section className="entry-form">
          <div className="title-sign">
            <Icon name="heart" size={24} />
          </div>
          <h2>
            {invite
              ? "초대장이 도착했어요"
              : signup
                ? "사잇날 시작하기"
                : "우리 공간 열기"}
          </h2>
          <p className="muted">
            {invite
              ? "로그인하고 상대의 커플 공간에 참여하세요."
              : "각자의 계정으로 둘만의 다이어리를 열어요."}
          </p>
          <div className="seg">
            <button
              type="button"
              aria-pressed={!signup}
              onClick={() => {
                setSignup(false);
                setSent(false);
              }}
            >
              로그인
            </button>
            <button
              type="button"
              aria-pressed={signup}
              onClick={() => {
                setSignup(true);
                setSent(false);
              }}
            >
              회원가입
            </button>
          </div>
          <form onSubmit={submit} className="stack">
            <Field label="이메일">
              <input
                type="email"
                name="email"
                required
                autoComplete="email"
                placeholder="you@example.com"
              />
            </Field>
            <Field label="비밀번호">
              <input
                name="password"
                type="password"
                required
                minLength={signup ? 8 : 1}
                autoComplete={signup ? "new-password" : "current-password"}
                placeholder={signup ? "8자 이상 입력" : "비밀번호 입력"}
              />
            </Field>
            <Notice text={a.error} />
            {sent && (
              <p role="status" className="info">
                인증 메일을 보냈어요. 링크를 연 뒤 로그인해 주세요.
              </p>
            )}
            {!configured && (
              <p className="info">
                연결 준비 중이에요. 프로젝트에 Supabase URL과 공개 키를 설정하면
                로그인할 수 있어요.
              </p>
            )}
            <button className="primary wide" disabled={a.busy || !configured}>
              {a.busy ? "잠시만요…" : signup ? "계정 만들기" : "로그인"}{" "}
              <Icon name="arrow" />
            </button>
          </form>
        </section>
      </div>
    </main>
  );
}
export function Connect({
  invite,
  refresh,
}: {
  invite: string;
  refresh: () => Promise<void>;
}) {
  const [join, setJoin] = useState(Boolean(invite));
  const a = useAction();
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    void a.run(async () => {
      check(
        await db().rpc("connect_space", {
          nick: String(f.get("nick")).trim(),
          since_day: join ? null : f.get("since"),
          code: join ? String(f.get("code")).trim() : null,
        }),
      );
      await refresh();
    });
  }
  return (
    <main className="entrance">
      <header className="entry-head">
        <Brand />
        <button className="link" onClick={() => void a.run(signOut)}>
          로그아웃
        </button>
      </header>
      <div className="onboard card">
        <div className="title-sign">
          <Icon name="us" />
        </div>
        <h1>둘만의 공간 만들기</h1>
        <p className="muted">한 사람이 공간을 만들고 상대를 초대해요.</p>
        <div className="seg">
          <button aria-pressed={!join} onClick={() => setJoin(false)}>
            새 공간
          </button>
          <button aria-pressed={join} onClick={() => setJoin(true)}>
            초대로 참여
          </button>
        </div>
        <form className="stack" onSubmit={submit}>
          <Field label="내 닉네임">
            <input
              name="nick"
              autoComplete="nickname"
              maxLength={30}
              required
            />
          </Field>
          {join ? (
            <Field label="초대 코드">
              <input
                name="code"
                defaultValue={invite}
                autoCapitalize="none"
                spellCheck={false}
                required
              />
            </Field>
          ) : (
            <Field label="사귀기 시작한 날">
              <input type="date" name="since" max={koreaDay()} required />
            </Field>
          )}
          <Notice text={a.error} />
          <button className="primary" disabled={a.busy}>
            {join ? "공간에 참여하기" : "공간 만들기"}
          </button>
        </form>
      </div>
    </main>
  );
}
export function Invite() {
  const { space, open, refresh, notify } = useRoom();
  const a = useAction();
  const c = space.couple;
  const expired = Date.parse(c.invite_until) < Date.now();
  const url = window.location.origin + "/?invite=" + c.invite_code;
  return (
    <Dialog title="상대 초대하기" onClose={() => open(null)}>
      {space.members.length === 2 ? (
        <p>두 사람이 모두 연결됐어요.</p>
      ) : (
        <div className="stack">
          <p className="muted">
            상대가 자신의 계정으로 로그인한 뒤 이 초대를 열면 둘의 기록이
            연결돼요.
          </p>
          <Field label="초대 코드">
            <input
              readOnly
              value={c.invite_code}
              onFocus={(e) => e.target.select()}
            />
          </Field>
          <Field label="초대 링크">
            <input readOnly value={url} onFocus={(e) => e.target.select()} />
          </Field>
          <small>
            {expired
              ? "만료된 초대예요. 새 코드를 받아 주세요."
              : pretty(koreaDay(new Date(c.invite_until))) + "까지 유효해요."}
          </small>
          <button
            className="primary"
            disabled={expired || a.busy}
            onClick={() =>
              void a.run(async () => {
                await navigator.clipboard.writeText(url);
                notify("초대 링크를 복사했어요.");
              })
            }
          >
            초대 링크 복사
          </button>
          <button
            className="secondary"
            disabled={a.busy}
            onClick={() =>
              void a.run(async () => {
                check(await db().rpc("renew_invite"));
                await refresh();
                notify("새 초대 코드를 발급했어요.");
              })
            }
          >
            새 코드 발급
          </button>
          <Notice text={a.error} />
        </div>
      )}
    </Dialog>
  );
}
export function Settings() {
  const { space, uid, open, refresh, today, notify } = useRoom();
  const a = useAction();
  const me = space.members.find((m) => m.user_id === uid)!;
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    void a.run(async () => {
      const file = f.get("photo") as File;
      let photo: string | null = null;
      if (file?.size) {
        if (
          !file.type.startsWith("image/") &&
          !/\.(heic|heif)$/i.test(file.name)
        )
          throw new Error("커플 사진을 골라 주세요.");
        photo = (await uploadFile(file, space.couple.id, uid)).path;
      }
      const since = String(f.get("since"));
      const change = await db().rpc("save_profile", {
        nick: String(f.get("nick")).trim(),
        since_day: since === space.couple.start_day ? null : since,
        photo_path: photo,
      });
      if (change.error) {
        if (photo && change.status >= 400 && change.status < 500)
          await bucket().remove([photo]);
        check(change);
      }
      await refresh();
      notify("프로필을 저장했어요.");
      open(null);
    });
  }
  return (
    <Dialog
      title="커플 프로필"
      onClose={() => {
        if (!a.busy) open(null);
      }}
    >
      <form onSubmit={submit} className="stack">
        {space.couple.cover_path && (
          <SignedMedia
            className="cover-preview"
            path={space.couple.cover_path}
            mime="image/jpeg"
            alt="우리 커플 사진"
          />
        )}
        <Field label="내 닉네임">
          <input
            required
            maxLength={30}
            name="nick"
            defaultValue={me.nickname}
          />
        </Field>
        <Field label="사귀기 시작한 날">
          <input
            type="date"
            name="since"
            required
            max={today}
            defaultValue={space.couple.start_day}
          />
        </Field>
        <Field label="커플 사진">
          <input type="file" accept="image/*" name="photo" />
        </Field>
        <Notice text={a.error} />
        <button className="primary" disabled={a.busy}>
          프로필 저장
        </button>
        <button
          type="button"
          className="link"
          disabled={a.busy}
          onClick={() => void a.run(signOut)}
        >
          로그아웃
        </button>
      </form>
    </Dialog>
  );
}
