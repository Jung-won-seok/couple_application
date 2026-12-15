import { parseNaverShare } from "./naver.ts";

export const HOME_INPUT_MAX_LENGTH = 4096;

export type HomeInput = {
  kind: "address" | "building" | "point" | "manual" | "review" | "invalid";
  query: string;
  point?: { lat: number; lng: number };
  message?: string;
};

const invalid = (): HomeInput => ({
  kind: "invalid",
  query: "",
  message: "주소나 네이버지도 공유 링크를 다시 확인해 주세요.",
});
const review = (query = ""): HomeInput => ({
  kind: "review",
  query,
  message: "상세 주소와 메모를 빼고 검색할 주소나 건물명만 확인해 주세요.",
});

const province =
  /^(?:서울|부산|대구|인천|광주|대전|울산|세종|경기|강원|[충전경][남북]|제주|경기도|강원도|(?:충청|전라|경상)[남북]도|제주도|(?:강원|전북|제주)특별자치도)$/;
const district = /^[가-힣][가-힣·.]{0,14}\d{0,2}[시군구읍면동리]$/;
const privateText =
  /비밀|비번|번호|현관|출입|호수\s*[:：]|전화|연락|메모|암호|문앞|도어락|우리집|내집|password|passcode|(?:^|\s)(?:집|내|우리|동생|친구|엄마|아빠)\s/i;
const street = /^[가-힣0-9·.]{1,30}(?:로|길)$/;
const parcel = /^[가-힣][가-힣·.]{0,14}\d{0,2}[동가리읍면]$/;
const numbered =
  /^(.{1,68}?[로길동가리읍면])\s*(?:(산|지하)\s*)?([1-9]\d{0,4}(?:-\d{1,4})?)(?:번지)?(?=$|[\s,(])/;
const building =
  /^(?:[가-힣a-zA-Z0-9·.]{1,35}(?:아파트|오피스텔|빌라|빌딩|타워|맨션|주택|마을|주공|파크|팰리스|자이|캐슬|힐스테이트|래미안|더샵|푸르지오|위브|시티|하우스|센터|도서관|시청|구청|청사|APT)|자이|래미안|힐스테이트|더샵|푸르지오|아이파크)(?:\d{1,2}(?:차|단지))?$/i;

// Only accept a geographic prefix. Never send arbitrary tokens preceding
// an address or an apartment name (they can contain a personal message).
function regions(parts: string[]) {
  return (
    parts.length <= 5 &&
    parts.every((p) => province.test(p) || district.test(p))
  );
}

function cleanLine(text: string) {
  return text
    .normalize("NFKC")
    .replace(/\s+/g, " ")
    .trim()
    .replace(
      /^\[?(?:도로명(?:\s*주소)?|지번(?:\s*주소)?|(?:집\s*)?주소)\]?(?:\s*:\s*|\s+)/,
      "",
    )
    .replace(/^(?:\(\d{5}\)|\d{5})\s*/, "")
    .replace(/^대한민국\s+/, "")
    .replace(/(\d)\s*[-–]\s*(?=\d)/g, "$1-")
    .replace(/([로길]) (\d{1,4}(?:번)?길)(?= \d)/, "$1$2");
}

// Construct the public address from its parts, stopping at the building
// or parcel number. Never submit the tail, even if it looks harmless.
function addressOf(line: string) {
  const match = numbered.exec(line);
  if (!match) return;
  const [, prefix, extra, number] = match;
  const area = prefix.split(" ");
  const last = area.pop()!;
  // A share can prefix the address with a building name on the same line.
  const title = area.findIndex(
    (part) => building.test(part) && !district.test(part),
  );
  if (title >= 0) area.splice(title, 1);
  const road = street.test(last);
  if (
    (!road && !parcel.test(last)) ||
    !regions(area) ||
    privateText.test(prefix) ||
    /(?:아파트|오피스텔|빌라|빌딩|타워)\d*동/.test(prefix) ||
    (title >= 0 && !road && /^[가-힣]동$/.test(last)) ||
    (road && extra === "산") ||
    (!road && extra === "지하") ||
    /^\d{3,4}-\d{4}$/.test(number) ||
    /^\s+(?:동|호|층)(?:\s|$)/.test(line.slice(match[0].length))
  )
    return;
  return [...area, last, extra, number].filter(Boolean).join(" ");
}

function buildingOf(line: string) {
  const parts = line
    .split(
      /[,(]|\s+(?=(?:제?\d+\s*(?:동|호|층|-)|지하\s*\d+|공동현관|비번|메모|연락처))/,
      1,
    )[0]
    .trim()
    .replace(/([가-힣a-zA-Z]) (아파트|빌딩|오피스텔|타워|빌라|APT)(?=$| )/i, "$1$2")
    .replace(/ (\d{1,2}(?:차|단지))$/, "$1")
    .split(" ");
  const name = parts.pop()!;
  const value = [...parts, name].join(" ");
  if (
    building.test(name) &&
    regions(parts) &&
    !privateText.test(value) &&
    !/\d{4}|[0-9]+(?:동|호|층)/.test(name) &&
    value.length <= 80
  )
    return value;
}

/**
 * Parse a pasted share in memory. Only the query for address/building may
 * leave the device. The point is a separate destination, never a search term.
 */
export function parseHomeInput(raw: string): HomeInput {
  if (
    typeof raw !== "string" ||
    !raw.trim() ||
    raw.length > HOME_INPUT_MAX_LENGTH ||
    /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f<>\\\u202a-\u202e\u2066-\u2069\ufffd]/.test(raw)
  )
    return invalid();
  const text = raw.trim();
  const link =
    /(?:^|\s)(?:https?:\/\/|nmap:\/\/|(?:https|nmap)%3a%2f%2f)/i.exec(text);
  const share = link ? parseNaverShare(text) : null;
  if (link && !share) return invalid();
  const context = (link ? text.slice(0, link.index) : text).replace(
    /^\[(?:네이버\s*지도|naver\s*maps?)\]\s*/i,
    "",
  );
  if (/:\/\/|naver\.me\/|(?:javascript|data|mailto):/i.test(context))
    return invalid();

  // A search term can itself be a road address. Do not use a route's
  // starting point, app name, query parameters or text after a shared URL.
  const visible = context || (share && !share.point ? share.query : "");
  const lines = visible.split(/[\r\n]+/).map(cleanLine).filter(Boolean);
  const addresses = new Set<string>();
  for (const line of lines) {
    for (const part of line.split(/[(),]/)) {
      const address = addressOf(part.trim());
      if (address) addresses.add(address);
    }
  }
  const point = share?.point;
  if (addresses.size > 1)
    return { ...review(), message: "등록할 주소 하나만 입력해 주세요." };
  const [query] = addresses;
  if (query)
    return {
      kind: "address",
      query,
      ...(point ? { point } : {}),
    };
  // A malformed street/parcel next to a link could point somewhere else.
  // Never treat the destination as authoritative in that case.
  if (
    point &&
    lines.some((line) => /[로길동가리읍면]\s*(?:산|지하)?\s*\d/.test(line))
  )
    return review();
  if (point) return { kind: "point", point, query: "" };
  const name = lines.length ? buildingOf(lines[0]) : undefined;
  if (name) {
    if (lines.length === 1) return { kind: "building", query: name };
    if (lines.slice(1).every((line) => privateText.test(line)))
      return review(name);
  }
  if (share && !visible)
    return {
      kind: "manual",
      query: "",
      message: "링크만으로 집 위치를 알 수 없어요. 주소를 입력하거나 지도에서 지정해 주세요.",
    };
  return review();
}
