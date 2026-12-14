"use client";
import { useEffect, useState, useRef } from "react";
import { db } from "../lib/db";
import { naverSearch } from "../lib/naver";
import type { SearchResult } from "../lib/localSearch";
import { Dialog, Field, Icon } from "./ui";
import { PlaceMap } from "./PlaceMap";
import css from "./Places.module.css";

export function PlaceSearch({
  initial,
  close,
  create,
}: {
  initial: string;
  close: () => void;
  create: () => void;
}) {
  const [query, setQuery] = useState(initial);
  const [state, setState] = useState("idle");
  const [results, setResults] = useState<SearchResult[]>([]);
  const [show, setShow] = useState(-1);
  const control = useRef<AbortController | null>(null);
  useEffect(() => () => control.current?.abort(), []);
  function reset() {
    control.current?.abort();
    control.current = null;
    setResults([]);
    setShow(-1);
    setState("idle");
  }
  async function search() {
    if (!query.trim() || control.current) return;
    const controller = new AbortController();
    control.current = controller;
    setState("loading");
    setResults([]);
    setShow(-1);
    try {
      const {
        data: { session },
      } = await db().auth.getSession();
      if (!session) throw new Error();
      const response = await fetch("/api/places/search", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: "Bearer " + session.access_token,
        },
        body: JSON.stringify({ query: query.trim() }),
        cache: "no-store",
        signal: controller.signal,
      });
      if (controller.signal.aborted) return;
      if (response.status === 503) {
        setState("keys");
        return;
      }
      if (response.status === 429) {
        setState("quota");
        return;
      }
      if (!response.ok) throw new Error();
      const data = await response.json();
      if (!controller.signal.aborted) {
        setResults(data.items);
        setState("ready");
      }
    } catch {
      if (!controller.signal.aborted) setState("failure");
    } finally {
      if (control.current === controller) control.current = null;
    }
  }
  return (
    <Dialog title="네이버 지역 검색" onClose={close}>
      <div className="stack">
        <form
          className={css.lookup}
          onSubmit={(e) => {
            e.preventDefault();
            void search();
          }}
        >
          <Field label="지역이나 상호명">
            <input
              placeholder="예) 대전 유성구 파스타"
              type="search"
              maxLength={80}
              value={query}
              onChange={(e) => {
                reset();
                setQuery(e.target.value);
              }}
            />
          </Field>
          <button
            className="primary"
            disabled={!query.trim() || state === "loading"}
          >
            검색
          </button>
        </form>
        {!!query.trim() && (
          <a
            className={css.naver}
            href={naverSearch(query.trim())}
            target="_blank"
            rel="noreferrer"
          >
            네이버지도 웹에서 검색 <Icon name="arrow" size={17} />
          </a>
        )}
        <p className={css.hint} role="status">
          {state === "ready"
            ? results.length
              ? ""
              : "일치하는 장소가 없어요. 지역을 붙여 검색해 보세요."
            : state === "keys"
              ? "앱 안에서 검색하려면 네이버 검색 키가 필요해요. 위의 웹 검색을 이용해 주세요."
              : state === "quota"
                ? "검색 요청 한도에 도달했어요. 잠시 후 다시 시도해 주세요."
                : state === "failure"
                  ? "검색 결과를 불러오지 못했어요. 웹 검색도 이용할 수 있어요."
                  : state === "loading"
                    ? "검색 중…"
                    : "검색어가 네이버에 전달돼요. 상호명에 지역을 덧붙여 보세요."}
        </p>
        {state === "ready" && (
          <section className={css.results}>
            <h3>네이버 지역 검색 결과</h3>
            <a
              href="https://www.ncloud.com/product/applicationService/NAVERAPIHUB"
              target="_blank"
              rel="noreferrer"
            >
              NAVER 오픈 API ↗
            </a>
            {results.map((item, i) => (
              <article key={i}>
                <strong>{item.title}</strong>
                <small>{item.category}</small>
                {item.roadAddress && <p>{item.roadAddress}</p>}
                {item.address && <p>{item.address}</p>}
                {item.description && <p>{item.description}</p>}
                <a
                  href={
                    item.link || naverSearch(item.title + " " + item.address)
                  }
                  target="_blank"
                  rel="noreferrer"
                >
                  {item.link ? "원문 보기" : "네이버지도에서 검색"} ↗
                </a>
                {item.lat !== null && item.lng !== null && (
                  <>
                    <button
                      className="link"
                      onClick={() => setShow(i === show ? -1 : i)}
                    >
                      {i === show ? "접기" : "위치 확인"}
                    </button>
                    {i === show && (
                      <div className={css.smallMap}>
                        <PlaceMap
                          center={{ lat: item.lat, lng: item.lng }}
                          zoom={17}
                          places={[]}
                          onSelect={() => {}}
                          onView={() => {}}
                          locate={false}
                          locked
                          picking
                        />
                      </div>
                    )}
                  </>
                )}
              </article>
            ))}
          </section>
        )}
        <p className={css.hint}>
          검색 결과는 보관하지 않아요. 위치와 이름을 직접 지정해 우리 지도에
          남겨 주세요.
        </p>
        <button className="secondary wide" onClick={create}>
          직접 핀 찍고 저장하기
        </button>
      </div>
    </Dialog>
  );
}
