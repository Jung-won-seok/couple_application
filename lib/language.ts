import type { Category } from "./model";

export type Language = "ko" | "ru";

export function deviceLocale(saved: string | null, browser: string): Language {
  return saved === "ko" || saved === "ru"
    ? saved
    : /^ru(?:-|$)/i.test(browser)
      ? "ru"
      : "ko";
}
export function personalLocale(member: {
  slot: number;
  locale?: Language | null;
}): Language {
  return member.locale ?? (member.slot === 2 ? "ru" : "ko");
}

const labels = {
  홈: "Главная",
  캘린더: "Календарь",
  데이트: "Свидания",
  앨범: "Альбом",
  우리: "Мы",
  "개인 일정": "Личное",
  기념일: "Особая дата",
  맛집: "Рестораны",
  카페: "Кафе",
  디저트: "Десерты",
  술집: "Бары",
  기타: "Другое",
  전체: "Все",
  산책: "Прогулка",
  영화: "Кино",
  "전시·공연": "Выставки и концерты",
  쇼핑: "Шопинг",
  체험: "Впечатления",
  액티비티: "Активный отдых",
  운동: "Спорт",
  드라이브: "Прогулка на машине",
  여행: "Поездки",
  "사진 촬영": "Фотосессия",
  "집 데이트": "Свидание дома",
  계획: "Планы",
  "맛집 지도": "Карта мест",
  버킷리스트: "Мечты",
  크리스마스: "Рождество",
  새해: "Новый год",
  화이트데이: "Белый день",
  밸런타인데이: "День влюблённых",
  "원석 생일": "День рождения Вонсока",
  "야나 생일": "День рождения Яны",
  "일정 추가": "Добавить",
  "일정 저장": "Сохранить",
  수정: "Изменить",
  닫기: "Закрыть",
  삭제: "Удалить",
  취소: "Отмена",
  로그인: "Войти",
  로그아웃: "Выйти",
  "다시 시도": "Повторить",
  "저장 중…": "Сохранение…",
  "처리 중…": "Подожди…",
} as const;

export type Label = keyof typeof labels;
export function labelFor(lang: Language, key: Label) {
  return lang === "ko" ? key : labels[key];
}

export function categoryLabelFor(lang: Language, key: Category | "전체") {
  return lang === "ru" && key === "데이트" ? "Свидание" : labelFor(lang, key);
}

const plural = new Intl.PluralRules("ru-RU");
export function ruCount(n: number, one: string, few: string, many: string) {
  const form = plural.select(n);
  return form === "one" ? one : form === "few" ? few : many;
}

// Only auto-generated event names may be localized. A saved title is always literal.
export function eventTitle(
  lang: Language,
  event: { title: string; plan?: unknown },
) {
  if (lang === "ko" || event.plan) return event.title;
  const text = event.title;
  const match = /^(\d+)(일|주년)$/.exec(text);
  if (match) {
    const n = Number(match[1]);
    return (
      n +
      " " +
      (match[2] === "일"
        ? ruCount(n, "день", "дня", "дней")
        : ruCount(n, "год", "года", "лет")) +
      " вместе"
    );
  }
  return Object.hasOwn(labels, text) ? labels[text as Label] : text;
}
