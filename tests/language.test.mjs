import { test } from "node:test";
import assert from "node:assert/strict";
import {
  deviceLocale,
  personalLocale,
  categoryLabelFor,
  labelFor,
  eventTitle,
  ruCount,
} from "../lib/language.ts";
import { translateMessage } from "../lib/messages.ts";
import { pretty, koreaDay } from "../lib/calendar.ts";
import { categories } from "../lib/model.ts";

test("일정 분류 15개 순서와 번역은 데이트 탭 이름과 독립적이다", () => {
  assert.deepEqual(categories, [
    "데이트",
    "맛집",
    "카페",
    "산책",
    "영화",
    "전시·공연",
    "쇼핑",
    "체험",
    "액티비티",
    "운동",
    "드라이브",
    "여행",
    "사진 촬영",
    "집 데이트",
    "기타",
  ]);
  assert.deepEqual(
    categories.map((key) => categoryLabelFor("ko", key)),
    categories,
  );
  const ru = categories.map((key) => categoryLabelFor("ru", key));
  assert.equal(new Set(ru).size, 15);
  for (const name of ru) assert.match(name, /^[а-яё ]+$/iu);
  assert.equal(ru[0], "Свидание");
  assert.equal(labelFor("ru", "데이트"), "Свидания");
  assert.equal(categoryLabelFor("ru", "전체"), "Все");
});

test("개인별 언어와 로그인 화면의 기기 언어를 분리한다", () => {
  assert.equal(deviceLocale(null, "ru-KG"), "ru");
  assert.equal(deviceLocale("ko", "ru-RU"), "ko");
  assert.equal(deviceLocale("ru", "ko-KR"), "ru");
  assert.equal(deviceLocale("unknown", "en"), "ko");
  assert.equal(personalLocale({ slot: 1 }), "ko");
  assert.equal(personalLocale({ slot: 2, locale: null }), "ru");
  assert.equal(personalLocale({ slot: 2, locale: "ko" }), "ko");
  assert.equal(personalLocale({ slot: 1, locale: "ru" }), "ru");
});
test("러시아어 날짜와 복수형은 서울 날짜를 유지하고 직접 입력한 제목을 바꾸지 않는다", () => {
  const day = koreaDay(new Date("2026-12-31T15:01:00Z"));
  assert.equal(day, "2027-01-01");
  assert.match(pretty(day, true, "ru"), /1 января 2027/);
  assert.match(pretty(day, true, "ko"), /2027년/);
  assert.deepEqual(
    [1, 2, 5, 11, 22, 101].map((i) => ruCount(i, "день", "дня", "дней")),
    ["день", "дня", "дней", "дней", "дня", "день"],
  );
  assert.equal(eventTitle("ru", { title: "100일" }), "100 дней вместе");
  assert.equal(eventTitle("ru", { title: "2주년" }), "2 года вместе");
  assert.equal(eventTitle("ru", { title: "새해", plan: {} }), "새해");
  assert.equal(eventTitle("ru", { title: "새해" }), "Новый год");
  assert.equal(labelFor("ru", "카페"), "Кафе");
  assert.equal(labelFor("ko", "카페"), "카페");
});
test("업로드와 로그인 오류, 진행률은 각 언어로 표시하고 원문을 변형하지 않는다", () => {
  assert.equal(
    translateMessage("원본 전송 23%", "ru"),
    "Загрузка оригинала 23%",
  );
  assert.equal(translateMessage("보라의 사진", "ru"), "보라의 사진");
  for (const error of [
    "비밀번호는 숫자 4자리로 입력해 주세요.",
    "저장소 설정을 확인해 주세요.",
    "이 기록에 접근할 권한이 없어요.",
  ]) {
    assert.match(translateMessage(error, "ru"), /[а-я]/i);
    assert.equal(translateMessage(error, "ko"), error);
  }
});
