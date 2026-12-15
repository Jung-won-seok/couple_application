import type { Language } from "./language";

export const cardTopics = {
  likes: { ko: "좋아하는 것", ru: "Что я люблю" },
  discomfort: { ko: "불편한 것", ru: "Что мне неприятно" },
  support: { ko: "힘들 때", ru: "Когда мне трудно" },
  communication: { ko: "연락과 표현", ru: "Общение и чувства" },
  food: { ko: "음식과 취향", ru: "Еда и вкусы" },
  culture: { ko: "언어와 문화", ru: "Язык и культура" },
  other: { ko: "기타", ru: "Другое" },
} as const satisfies Record<string, Record<Language, string>>;
export type CardTopic = keyof typeof cardTopics;
export type CardLanguage = Language;
export const cardHints = [
  {
    ko: "내가 말수가 줄어들 때는 이렇게 해 주면 좋아.",
    ru: "Когда я замолкаю, мне помогает вот что…",
  },
  {
    ko: "별거 아닌 것 같아도 나한테는 정말 기쁜 행동이 있어.",
    ru: "Есть одна мелочь, которая меня очень радует.",
  },
  {
    ko: "우리 집에서는 이럴 때 이런 표현을 써.",
    ru: "У нас дома в таких случаях говорят вот так…",
  },
] as const;
export type CardDraft = {
  category: CardTopic;
  source_lang: CardLanguage;
  title: string;
  body: string;
  translated_title: string;
  translated_body: string;
  pinned: boolean;
};
export type AboutCard = CardDraft & {
  id: string;
  author_id: string;
  updated_at: string;
  revision: number;
};
export const newCard = (lang: CardLanguage): CardDraft => ({
  category: "likes",
  source_lang: lang,
  title: "",
  body: "",
  translated_title: "",
  translated_body: "",
  pinned: false,
});

// Mirror update_about_card. Send only editable columns, even for an existing row.
export function prepareCard(draft: CardDraft, old?: AboutCard): CardDraft {
  const title = draft.title.trim();
  const body = draft.body.trim();
  const sourceChanged = old && draft.source_lang !== old.source_lang;
  let translated_title = draft.translated_title.trim();
  let translated_body = draft.translated_body.trim();
  if (old && (sourceChanged || old.body !== body) && translated_body === old.translated_body)
    translated_body = "";
  if (
    !translated_body ||
    (old && (sourceChanged || old.title !== title) && translated_title === old.translated_title)
  )
    translated_title = "";
  return {
    category: draft.category,
    source_lang: draft.source_lang,
    title,
    body,
    translated_title,
    translated_body,
    pinned: draft.pinned,
  };
}

export function readCard(card: AboutCard, lang: CardLanguage) {
  const translated = lang !== card.source_lang && !!card.translated_body;
  const showTitleTranslation = translated && !!card.translated_title;
  return {
    title: showTitleTranslation ? card.translated_title : card.title,
    titleLang: showTitleTranslation ? lang : card.source_lang,
    body: translated ? card.translated_body : card.body,
    bodyLang: translated ? lang : card.source_lang,
    translated,
  };
}

function searchText(value: string) {
  return value.normalize("NFC").toLowerCase().replace(/ё/g, "е");
}

export function findCards(
  cards: AboutCard[],
  author: string,
  topic: CardTopic | "",
  query: string,
) {
  const search = searchText(query.trim());
  return cards
    .filter(
      (card) =>
        card.author_id === author &&
        (!topic || card.category === topic) &&
        (!search ||
          [card.title, card.body, card.translated_title, card.translated_body].some((value) =>
            searchText(value).includes(search),
          )),
    )
    .sort(
      (a, b) =>
        Number(b.pinned) - Number(a.pinned) ||
        Date.parse(b.updated_at) - Date.parse(a.updated_at) ||
        a.id.localeCompare(b.id),
    );
}
