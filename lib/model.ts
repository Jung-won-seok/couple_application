export const categories = [
  "데이트", "맛집", "카페", "산책", "영화", "전시·공연", "쇼핑", "체험",
  "액티비티", "운동", "드라이브", "여행", "사진 촬영", "집 데이트", "기타",
] as const;
export type Category = (typeof categories)[number];
export type Kind = "date" | "personal" | "anniversary";
export const kindName = {
  date: "데이트",
  personal: "개인 일정",
  anniversary: "기념일",
} as const;
export type Stop = {
  // A snapshot keeps the route readable after a saved place changes.
  place_id?: string;
  address?: string;
  lat?: number;
  lng?: number;
  name: string;
  day: string;
  time: string;
  url: string;
  memo: string;
};
export type Plan = {
  change_token: string;
  id: string;
  couple_id: string;
  kind: Kind;
  title: string;
  category: Category;
  start_day: string | null;
  end_day: string | null;
  annual: boolean;
  stops: Stop[];
  memo: string;
  revision: number;
  created_at: string;
  author_id: string;
};
export type Couple = {
  shared_ux?:boolean;
  id: string;
  revision: number;
  media_revision: number;
  places_revision?: number;
  links_revision?: number;
  homes_revision?: number;
  start_day: string;
  cover_path: string | null;
};
export type Member = {
  locale?: "ko" | "ru" | null;
  user_id: string;
  couple_id: string;
  nickname: string;
  slot: 1 | 2;
  birthday: string | null;
};
export type Home = Pick<Member, "couple_id" | "user_id"> & {
  lat: number;
  lng: number;
  revision: string;
};
export type Media = {
  id: string;
  couple_id: string;
  author_id: string;
  thumbnail_path: string | null;
  duration: number | null;
  width: number | null;
  height: number | null;
  file_size: number | null;
  favorite: boolean;
  plan_id: string | null;
  path: string;
  mime: string;
  day: string;
  fourcut: boolean;
  caption: string;
  created_at: string;
};
export type RecentAlbum = {
  planId: string | null;
  coverId: string;
  coverIds?: string[];
  photos: number;
  videos: number;
};
export type Moment = {
  change_token: string;
  id: string;
  plan_id: string;
  author_id: string;
  body: string;
};
export type Wish = {
  id: string;
  author_id: string;
  title: string;
  private: boolean;
  kind: string;
};
export type Song = {
  id: string;
  title: string;
  artist: string;
  url: string;
  reason: string;
  author_id: string;
};
export type Goal = { id: string; title: string; target: number; unit: string };
export type Entry = {
  id: string;
  goal_id: string;
  amount: number;
  author_id: string;
};
export type Answer = {
  prediction?: string | null;
  id: string;
  question: string;
  body: string;
  author_id: string;
};
export const placeCategories = [
  "맛집",
  "카페",
  "디저트",
  "술집",
  "기타",
] as const;
export type PlaceCategory = (typeof placeCategories)[number];
type PlaceRecord = {
  id: string;
  couple_id: string;
  author_id: string;
  revision: number;
  created_at: string;
  updated_at: string;
};
export type Place = PlaceRecord & {
  name: string;
  address: string;
  category: PlaceCategory;
  menu: string;
  price: string;
  memo: string;
  naver_url: string;
  lat: number | null;
  lng: number | null;
  visited_on: string | null;
  revisit: boolean;
  archived_at: string | null;
};
export type PlaceReview = PlaceRecord & {
  place_id: string;
  rating: number;
  body: string;
  menu: string;
};
type PlaceLink = {
  id: string;
  couple_id: string;
  place_id: string;
  created_at: string;
};
export type PlaceMedia = PlaceLink & { media_id: string; is_cover: boolean };
export type PlacePlanLink = PlaceLink & { plan_id: string };
export type MediaIndexEntry = Pick<
  Media,
  "id" | "plan_id" | "mime" | "thumbnail_path"
>;
export type Space = {
  homes?: Home[];
  places: Place[];
  placeMedia: PlaceMedia[];
  placePlanLinks: PlacePlanLink[];
  linkedPlans: Map<string, Set<string>>;
  placeReviews: PlaceReview[];
  couple: Couple;
  mediaLoaded: boolean;
  members: Member[];
  plans: Plan[];
  media: Media[];
  mediaIndex: MediaIndexEntry[];
  moments: Moment[];
  wishes: Wish[];
  songs: Song[];
  goals: Goal[];
  entries: Entry[];
  invites?:{id:string;author_id:string;question:string}[];
  changes?:{id:string;author_id:string;goal_id:string;previous:number;replacement:number|null;changed_at:string}[];
  answers: Answer[];
};
export const questions = [
  {
    id: "walk",
    text: "여행 첫날, 우리의 선택은?",
    choices: ["목적지 없이 산책", "예약한 맛집부터"],
  },
  {
    id: "photo",
    text: "사진 한 장만 남긴다면?",
    choices: ["함께 웃는 셀카", "상대가 찍어준 사진"],
  },
  {
    id: "weekend",
    text: "비 오는 주말엔 어디로 갈까?",
    choices: ["집에서 영화 보기", "창가가 있는 카페"],
  },
  { id: "first", text: "내가 처음 편하게 느껴졌던 순간은?", choices: [] },
  { id: "language", text: "상대에게 꼭 알려주고 싶은 표현은?", choices: [] },
  { id: "next", text: "다음 여행에서 꼭 같이 해보고 싶은 일은?", choices: [] },
];
export function webUrl(value: string) {
  try {
    const url = new URL(value);
    return ["http:", "https:"].includes(url.protocol) ? url.href : null;
  } catch {
    return null;
  }
}
