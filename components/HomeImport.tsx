"use client";

import { useLocale } from "./Language";
import { placeText, placeMessage } from "../lib/placeMessages";
import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { HOME_INPUT_MAX_LENGTH, parseHomeInput } from "../lib/homeInput";
import { lookupHome, type HomeCandidate } from "../lib/homeLookup";
import { validPoint, sameView, type MapPoint } from "../lib/mapGeometry";
import { Dialog, Icon, Notice } from "./ui";
import places from "./Places.module.css";
import css from "./HomeImport.module.css";

type Source =
  | { kind: "manual" }
  | { kind: "reference"; item: HomeCandidate }
  | { kind: "link" | "gps"; point: MapPoint };

export type HomePreview = {
  source: Source;
  search: () => void;
  chooseAgain?: () => void;
  methods: () => void;
};

type Props = {
  editing: boolean;
  cancel: () => void;
  children: (preview: HomePreview) => ReactNode;
};

const missing =
  "정확한 집 위치를 찾지 못했어요. 주소를 다시 확인하거나 지도에서 직접 선택해 주세요.";

export function HomeResult({ item }: { item: HomeCandidate }) {
  const tr = placeText(useLocale().lang);
  return (
    <span className={css.result}>
      <strong>{item.title || item.roadAddress || item.address}</strong>
      {item.roadAddress && item.roadAddress !== item.title && (
        <span>{tr("도로명 ·")} {item.roadAddress}</span>
      )}
      {item.address && item.address !== item.title && (
        <span>{tr("지번 ·")} {item.address}</span>
      )}
    </span>
  );
}

export function HomeSource({ item }: { item: HomeCandidate }) {
  const tr = placeText(useLocale().lang);
  return (
    <div className={css.source}>
      {item.source === "building"
        ? tr("네이버 지역 검색")
        : tr("네이버 지도 주소 검색")}
      {item.link && (
        <a href={item.link} target="_blank" rel="noreferrer">
          {tr("원문 보기 ↗")}
        </a>
      )}
    </div>
  );
}

// Keep the text and results within this edit session. Going back from a
// preview unmounts the picker, clearing its draft without querying again.
export function HomeImport({ editing, cancel, children }: Props) {
  const { lang } = useLocale();
  const tr = placeText(lang);
  const [step, setStep] = useState<"methods" | "input" | "results" | Source>(
    "methods",
  );
  const [raw, setRaw] = useState("");
  const [results, setResults] = useState<{
    items: HomeCandidate[];
    link?: MapPoint;
  }>();
  const [message, setMessage] = useState("");
  const [suggestion, setSuggestion] = useState("");
  const [busy, setBusy] = useState<"paste" | "search" | "gps">();
  const input = useRef<HTMLTextAreaElement>(null);
  const pending = useRef<AbortController>(undefined);
  useLayoutEffect(() => () => pending.current?.abort(), []);

  function reset() {
    pending.current?.abort();
    pending.current = undefined;
    setBusy(undefined);
    setMessage("");
    setSuggestion("");
    setResults(undefined);
  }
  function go(next: "input" | "methods" | { kind: "manual" }) {
    reset();
    setStep(next);
  }
  function change(text: string) {
    reset();
    // Reject the entire paste rather than truncating a URL or an address.
    if (text.length > HOME_INPUT_MAX_LENGTH) {
      setRaw("");
      setMessage("내용이 너무 길어요. 주소나 공유 링크만 붙여넣어 주세요.");
      return;
    }
    setRaw(text);
  }
  function start(task: NonNullable<typeof busy>) {
    reset();
    const request = new AbortController();
    pending.current = request;
    setBusy(task);
    return request.signal;
  }
  function finish(signal: AbortSignal) {
    if (signal.aborted || pending.current?.signal !== signal) return false;
    pending.current = undefined;
    setBusy(undefined);
    return true;
  }

  async function paste() {
    if (pending.current) return;
    const signal = start("paste");
    try {
      const text = await navigator.clipboard.readText();
      if (finish(signal)) change(text);
    } catch {
      if (!finish(signal)) return;
      setMessage("입력칸을 길게 눌러 붙여넣기를 선택해 주세요.");
      input.current?.focus();
    }
  }

  function locate() {
    if (pending.current) return;
    const signal = start("gps");
    function failed(error?: GeolocationPositionError) {
      if (!finish(signal)) return;
      setMessage(
        error?.code === 1
          ? "위치 권한이 꺼져 있어요. 주소를 붙여넣거나 지도에서 직접 선택해 주세요."
          : "현재 위치를 확인하지 못했어요. 주소나 지도로 선택해 주세요.",
      );
    }
    try {
      navigator.geolocation.getCurrentPosition(
        ({ coords }) => {
          const point = { lat: coords.latitude, lng: coords.longitude };
          if (!validPoint(point)) return failed();
          if (finish(signal)) setStep({ kind: "gps", point });
        },
        failed,
        { maximumAge: 0, timeout: 10000 },
      );
    } catch {
      failed();
    }
  }

  async function check() {
    if (pending.current || !raw.trim()) return;
    input.current?.blur();
    const { kind, point, query, message } = parseHomeInput(raw);
    if (kind === "point" && point && validPoint(point)) {
      setStep({ kind: "link", point });
      return;
    }
    if (kind !== "address" && kind !== "building") {
      setMessage(message || missing);
      setSuggestion(kind === "review" ? query : "");
      return;
    }
    const signal = start("search");
    try {
      const items = (await lookupHome(kind, query, signal)).filter(validPoint);
      if (!finish(signal)) return;
      if (!items.length) return setMessage(missing);
      // Only an explicit destination in the pasted link can be used as-is.
      // If the address differs, require a choice before showing either pin.
      if (items.length === 1 && !items[0].partial) {
        if (!point) return setStep({ kind: "reference", item: items[0] });
        if (
          sameView({ center: point, zoom: 17 }, { center: items[0], zoom: 17 })
        )
          return setStep({ kind: "link", point });
      }
      setResults({ items, link: point });
      setStep("results");
    } catch (error) {
      if (finish(signal))
        setMessage(error instanceof Error ? error.message : missing);
    }
  }

  const manual = () => go({ kind: "manual" });
  const search = () => go("input");
  const methods = () => go("methods");
  if (typeof step !== "string")
    return children({
      source: step,
      search,
      methods,
      chooseAgain: results ? () => setStep("results") : undefined,
    });

  if (step === "methods")
    return (
      <Dialog title={editing ? tr("집 위치 수정") : tr("내 집 등록")} onClose={cancel}>
        <div className={places.methods} aria-busy={!!busy}>
          <button aria-label={tr("네이버지도에서 가져오기")} onClick={search}>
            <span>
              <Icon name="home" size={23} />
            </span>
            <span className={places.info}>
              <strong>{tr("네이버지도에서 가져오기")}</strong>
              <small>{tr("주소나 공유 링크를 붙여넣어 주세요")}</small>
            </span>
            <Icon name="right" size={16} />
          </button>
          <button aria-label={tr("지도에서 직접 지정")} onClick={manual}>
            <span>
              <Icon name="date" size={23} />
            </span>
            <span className={places.info}>
              <strong>{tr("지도에서 직접 지정")}</strong>
              <small>{tr("지도를 움직여 집 위치를 선택해요")}</small>
            </span>
            <Icon name="right" size={16} />
          </button>
          <button
            aria-label={editing ? tr("현재 위치로 변경") : tr("현재 위치로 등록")}
            onClick={locate}
            disabled={!!busy}
          >
            <span>
              <svg
                width="23"
                height="23"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.6"
                aria-hidden="true"
              >
                <circle cx="12" cy="12" r="8" />
                <circle cx="12" cy="12" r="3" />
                <path d="M12 1v3m0 16v3M1 12h3m16 0h3" />
              </svg>
            </span>
            <span className={places.info}>
              <strong>
                {editing ? tr("현재 위치로 변경") : tr("현재 위치로 등록")}
              </strong>
              <small role="status">
                {busy
                  ? tr("현재 위치를 확인하고 있어요…")
                  : tr("지금 있는 곳을 지도에서 확인해요")}
              </small>
            </span>
            <Icon name="right" size={16} />
          </button>
          <Notice text={placeMessage(lang, message)} />
        </div>
      </Dialog>
    );

  if (step === "results" && results)
    return (
      <Dialog key="results" title={tr("집 위치 선택")} onClose={cancel}>
        <div className={css.panel}>
          <p>
            {results.link
              ? tr("주소와 공유 링크의 위치가 일치하는지 확인할 수 없어요. 확인할 위치를 골라 주세요.")
              : results.items.length === 1 && results.items[0].partial
                ? tr("정확히 일치하는지 도로명과 지번을 확인해 주세요.")
                : tr("주소를 확인하고 우리 집을 골라 주세요.")}
          </p>
          {results.items.map((item, index) => (
            <article key={index} className={css.item}>
              <button onClick={() => setStep({ kind: "reference", item })}>
                <HomeResult item={item} />
                <Icon name="right" size={18} />
              </button>
              <HomeSource item={item} />
            </article>
          ))}
          {results.link && (
            <button
              className="secondary"
              onClick={() =>
                results.link && setStep({ kind: "link", point: results.link })
              }
            >
              {tr("공유 링크의 위치")} <Icon name="right" size={16} />
            </button>
          )}
          <button className="link" onClick={search}>
            {tr("다른 주소 검색")}
          </button>
        </div>
      </Dialog>
    );

  return (
    <Dialog key="input" title={tr("네이버지도에서 가져오기")} onClose={cancel}>
      <div className={css.panel} aria-busy={!!busy}>
        <p>{tr("네이버지도에서 집 주소나 공유 링크를 복사해서 붙여넣어 주세요.")}</p>
        <div className={css.field}>
          <textarea
            ref={input}
            aria-label={tr("집 주소 또는 공유 링크")}
            autoComplete="off"
            autoCorrect="off"
            spellCheck={false}
            rows={3}
            placeholder={tr("도로명주소, 지번주소 또는 공유 링크")}
            value={raw}
            onChange={(event) => change(event.target.value)}
          />
          <div>
            <button onClick={paste} disabled={!!busy}>
              {busy === "paste" ? tr("붙여넣는 중…") : tr("붙여넣기")}
            </button>
            <button disabled={!raw && !busy} onClick={() => change("")}>
              {tr("전체 지우기")}
            </button>
          </div>
        </div>
        <small>
          {tr("동·호수와 개인 메모는 빼 주세요. 위치 확인에 필요한 주소나 건물명만 네이버에 보내며 입력한 글은 저장하지 않아요.")}
        </small>
        <Notice text={placeMessage(lang, message)} />
        {suggestion && (
          <button className="secondary" onClick={() => change(suggestion)}>
            {suggestion} {tr("· 입력칸에 넣기")}
          </button>
        )}
        <button
          className="primary"
          disabled={!!busy || !raw.trim()}
          onClick={check}
          aria-live="polite"
        >
          {busy === "search" ? tr("위치 확인 중…") : tr("집 위치 확인하기")}
        </button>
        <button className="secondary" onClick={manual}>
          {tr("지도에서 직접 지정")}
        </button>
        <button className="link" onClick={methods}>
          <Icon name="left" size={15} /> {tr("등록 방법 선택")}
        </button>
      </div>
    </Dialog>
  );
}
