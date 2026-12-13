"use client";
import { useRef, useState, type FormEvent } from "react";
import { bucket, check, db, message, uploadFile } from "../lib/db";
import { koreaDay, pretty } from "../lib/calendar";
import type { Media, Plan } from "../lib/model";
import { useRoom } from "./room";
import {
  Dialog,
  Empty,
  Field,
  Icon,
  Notice,
  Section,
  SignedMedia,
  useAction,
} from "./ui";
import { PageHead } from "./Views";
export function Album() {
  const { space, open } = useRoom();
  const [mode, setMode] = useState("날짜별"),
    [limit, setLimit] = useState(24);
  const records = space.media.filter((m) => mode !== "인생네컷" || m.fourcut);
  const groups = new Map<string, Media[]>();
  for (const m of records.slice(0, limit)) {
    const group = mode === "데이트별" ? m.plan_id || "unlinked" : m.day;
    const list = groups.get(group) ?? [];
    list.push(m);
    groups.set(group, list);
  }
  return (
    <>
      <PageHead title="커플 앨범">
        <button className="primary" onClick={() => open({ type: "upload" })}>
          <Icon name="plus" size={16} /> 올리기
        </button>
      </PageHead>
      <div className="seg">
        {["날짜별", "데이트별", "인생네컷"].map((t) => (
          <button
            key={t}
            aria-pressed={mode === t}
            onClick={() => {
              setMode(t);
              setLimit(24);
            }}
          >
            {t}
          </button>
        ))}
      </div>
      {!records.length && (
        <Empty
          icon="album"
          title={
            mode === "인생네컷"
              ? "둘의 네컷 사진을 모아 봐요"
              : "함께 찍은 첫 사진을 올려요"
          }
          action={
            <button
              className="secondary"
              onClick={() => open({ type: "upload" })}
            >
              사진·영상 올리기
            </button>
          }
        />
      )}
      {Array.from(groups).map(([key, items]) => {
        const plan = space.plans.find((p) => p.id === key);
        return (
          <Section
            key={key}
            title={
              mode === "데이트별"
                ? plan?.title || "연결할 데이트 선택 전"
                : pretty(key, true)
            }
            action={
              plan && (
                <button
                  className="link"
                  onClick={() => open({ type: "detail", id: plan.id })}
                >
                  데이트 보기
                </button>
              )
            }
          >
            <div className="media-grid">
              {items.map((m) => (
                <figure key={m.id}>
                  <SignedMedia
                    onOpen={() => open({ type: "media", media: m })}
                    path={m.path}
                    mime={m.mime}
                    alt={m.caption || "둘의 사진"}
                  />
                  <figcaption>
                    <button onClick={() => open({ type: "media", media: m })}>
                      {m.fourcut && <Icon name="album" size={14} />}{" "}
                      {m.caption ||
                        (m.fourcut
                          ? "인생네컷"
                          : m.mime.startsWith("video")
                            ? "영상 상세"
                            : "사진 상세")}{" "}
                      <Icon name="right" size={14} />
                    </button>
                  </figcaption>
                </figure>
              ))}
            </div>
          </Section>
        );
      })}
      {records.length > limit && (
        <button className="secondary wide" onClick={() => setLimit(limit + 24)}>
          더 보기
        </button>
      )}
    </>
  );
}
function DateOptions({ plans }: { plans: Plan[] }) {
  return (
    <>
      <option value="">연결하지 않음</option>
      {plans
        .filter((p) => p.kind === "date" && p.start_day)
        .sort((a, b) => b.start_day!.localeCompare(a.start_day!))
        .map((p) => (
          <option value={p.id} key={p.id}>
            {p.title} · {p.start_day}
          </option>
        ))}
    </>
  );
}
export function Upload({ plan }: { plan?: Plan }) {
  const { space, uid, today, open, refresh, notify } = useRoom(),
    a = useAction();
  const [files, setFiles] = useState<File[]>([]),
    [day, setDay] = useState(plan?.start_day || today),
    [link, setLink] = useState(plan?.id || ""),
    [progress, setProgress] = useState("");
  const [individualDays, setIndividualDays] = useState(true);
  const uploadIds = useRef(new WeakMap<File, string>());
  function close() {
    if (!a.busy) open(plan ? { type: "detail", id: plan.id } : null);
  }
  function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    void a.run(async () => {
      if (!files.length) throw new Error("먼저 올릴 파일을 골라 주세요.");
      let done = 0;
      try {
        for (const file of files) {
          setProgress(done + 1 + " / " + files.length + " 올리는 중");
          const id = uploadIds.current.get(file) ?? crypto.randomUUID();
          uploadIds.current.set(file, id);
          const uploaded = await uploadFile(file, space.couple.id, uid, id);
          const result = await db()
            .from("media")
            .insert({
              id,
              couple_id: space.couple.id,
              ...uploaded,
              day:
                !plan &&
                individualDays &&
                f.has("individual") &&
                file.lastModified
                  ? koreaDay(new Date(file.lastModified))
                  : day,
              plan_id: link || null,
              fourcut: f.has("strip"),
              caption: String(f.get("caption") || "").trim(),
            });
          if (result.error?.code === "23505") {
            const saved = check(
              await db()
                .from("media")
                .select("path")
                .eq("id", id)
                .maybeSingle(),
            );
            if (saved?.path !== uploaded.path)
              throw new Error("파일 등록 상태를 확인하고 다시 시도해 주세요.");
          } else if (result.error) {
            if (result.status >= 400 && result.status < 500)
              await bucket().remove([uploaded.path]);
            check(result);
          }
          done++;
          setFiles(files.slice(done));
          if (
            f.has("individual") &&
            files.length - done === 1 &&
            files[done].lastModified
          ) {
            setDay(koreaDay(new Date(files[done].lastModified)));
          }
        }
        await refresh();
        notify(done + "개를 앨범에 저장했어요.");
        open(plan ? { type: "detail", id: plan.id } : null);
      } catch (err) {
        if (done) await refresh().catch(() => {});
        throw new Error((done ? done + "개 저장 완료. " : "") + message(err));
      } finally {
        setProgress("");
      }
    });
  }
  return (
    <Dialog title="사진·영상 올리기" onClose={close}>
      <form className="stack" onSubmit={save}>
        <Field label="사진 또는 동영상">
          <input
            type="file"
            accept="image/*,video/*"
            multiple
            disabled={a.busy}
            onChange={(e) => {
              const list = Array.from(e.target.files || []);
              setFiles(list);
              if (!plan && list[0]?.lastModified)
                setDay(koreaDay(new Date(list[0].lastModified)));
            }}
          />
        </Field>
        <small className="muted">
          {files.length ? files.length + "개 선택 · " : ""}파일당 최대 50MB
        </small>
        {!plan && files.length > 1 && (
          <label className="check">
            <input
              type="checkbox"
              name="individual"
              checked={individualDays}
              onChange={(e) => setIndividualDays(e.target.checked)}
            />
            각 파일의 날짜로 정리
          </label>
        )}
        <Field label="앨범 날짜">
          <input
            type="date"
            required
            value={day}
            disabled={!plan && files.length > 1 && individualDays}
            onChange={(e) => setDay(e.target.value)}
          />
        </Field>
        <Field label="연결할 데이트">
          <select value={link} onChange={(e) => setLink(e.target.value)}>
            <DateOptions plans={space.plans} />
          </select>
        </Field>
        <label className="check">
          <input type="checkbox" name="strip" />
          인생네컷 모음에도 담기
        </label>
        <Field label="사진 설명">
          <input
            maxLength={160}
            name="caption"
            placeholder="이 순간을 한마디로"
          />
        </Field>
        <Notice text={a.error} />
        <button className="primary" disabled={a.busy || !files.length}>
          {progress || "앨범에 저장"}
        </button>
      </form>
    </Dialog>
  );
}
export function MediaDetail({ media }: { media: Media }) {
  const { space, open, refresh, notify } = useRoom();
  const m = space.media.find((x) => x.id === media.id) ?? media,
    a = useAction();
  const plan = space.plans.find((p) => p.id === m.plan_id);
  function edit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    void a.run(async () => {
      check(
        await db()
          .from("media")
          .update({
            day: f.get("day"),
            caption: String(f.get("caption") || "").trim(),
            plan_id: f.get("plan") || null,
            fourcut: f.has("strip"),
          })
          .eq("id", m.id)
          .select("id")
          .single(),
      );
      await refresh();
      notify("앨범 정보를 저장했어요.");
      open(null);
    });
  }
  return (
    <Dialog
      title={m.caption || "추억 상세"}
      onClose={() => {
        if (!a.busy) open(null);
      }}
    >
      <div className="stack">
        <SignedMedia
          className="full-media"
          path={m.path}
          mime={m.mime}
          alt={m.caption || "우리의 사진"}
        />
        {plan && (
          <button
            className="invite-banner"
            onClick={() => open({ type: "detail", id: plan.id })}
          >
            <span>
              <Icon name="date" />
              {plan.title} · 두 사람의 소감
            </span>
            <Icon name="right" />
          </button>
        )}
        <form className="stack" onSubmit={edit}>
          <Field label="앨범 날짜">
            <input type="date" name="day" defaultValue={m.day} required />
          </Field>
          <Field label="연결할 데이트">
            <select name="plan" defaultValue={m.plan_id || ""}>
              <DateOptions plans={space.plans} />
            </select>
          </Field>
          <Field label="설명">
            <input name="caption" defaultValue={m.caption} maxLength={160} />
          </Field>
          <label className="check">
            <input type="checkbox" name="strip" defaultChecked={m.fourcut} />
            인생네컷
          </label>
          <Notice text={a.error} />
          <button className="primary" disabled={a.busy}>
            변경사항 저장
          </button>
        </form>
      </div>
    </Dialog>
  );
}
