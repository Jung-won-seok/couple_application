import { mediaType } from "./upload";
import { indexLinkedPlans } from "./placeLinks";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { Couple, Member, Space } from "./model";
const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
export const configured = Boolean(url && key);
let client: SupabaseClient | undefined;
export function db() {
  if (!url || !key) throw new Error("Supabase 연결 설정을 먼저 완료해 주세요.");
  return (client ??= createClient(url, key, {
    auth: { detectSessionInUrl: false },
  }));
}
export const loginIds = { won: "wonseok", yana: "yana" } as const;

export async function signIn(person: keyof typeof loginIds, password: string) {
  const response = await fetch("/api/login", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ person: loginIds[person], password }),
    cache: "no-store",
  });
  if (response.status === 429)
    throw new Error("시도가 너무 많아요. 잠시 후 다시 로그인해 주세요.");
  if (response.status === 503)
    throw new Error("두 계정의 연결 설정을 확인해 주세요.");
  if (!response.ok)
    throw new Error(
      response.status === 401
        ? "선택한 캐릭터와 비밀번호를 확인해 주세요."
        : "로그인할 수 없어요. 잠시 후에 다시 시도해 주세요.",
    );
  const { access_token, refresh_token } = await response.json();
  const { error } = await db().auth.setSession({ access_token, refresh_token });
  if (error) throw new Error("로그인 시간이 만료됐어요. 다시 시도해 주세요.");
}
export function check<T>(result: {
  data: T;
  error: { message: string } | null;
}) {
  if (result.error) throw new Error(result.error.message);
  return result.data;
}
export async function signOut() {
  const { error } = await db().auth.signOut({ scope: "local" });
  if (error) throw new Error(error.message);
}
export function message(error: unknown) {
  const raw = error instanceof Error ? error.message : String(error);
  if (/rate limit/i.test(raw))
    return "요청이 많아요. 잠시 후 다시 시도해 주세요.";
  if (/failed to fetch|networkerror/i.test(raw))
    return "네트워크 연결을 확인하고 다시 시도해 주세요.";
  if (/duplicate key/i.test(raw))
    return "이미 등록된 기록이에요. 화면을 다시 확인해 주세요.";
  if (/row.level security|permission denied/i.test(raw))
    return "이 기록에 접근할 권한이 없어요.";
  if (/0 rows|single JSON object/i.test(raw))
    return "기록이 변경됐어요. 다시 열어 확인해 주세요.";
  return raw;
}
export async function readSpace(
  uid: string,
  fullAlbum = false,
  previous?: Space | null,
): Promise<Space | null> {
  const me = check(
    await db()
      .from("members")
      .select("couple_id")
      .eq("user_id", uid)
      .maybeSingle(),
  ) as Pick<Member, "couple_id"> | null;
  if (!me) return null;
  const cid = me.couple_id;
  async function rows<T>(table: string, columns = "*"): Promise<T[]> {
    const all: T[] = [];
    const batch = 300;
    for (let start = 0; ; start += batch) {
      const query = db().from(table).select(columns).eq("couple_id", cid);
      if (table === "media") query.order("created_at", { ascending: false });
      const result = check(
        await query
          .order(table === "members" ? "slot" : "id")
          .range(start, start + batch - 1),
      ) as T[];
      all.push(...result);
      if (result.length < batch) return all;
    }
  }
  const couple = check(
    await db().from("couples").select("*").eq("id", cid).single(),
  ) as Couple;
  // Keep an already-open album across tab switches and unrelated changes.
  const reuse =
    previous?.couple.id === cid &&
    previous?.members.some((m) => m.user_id === uid) &&
    couple.media_revision != null &&
    previous.couple.media_revision === couple.media_revision;
  const mediaLoaded = fullAlbum || Boolean(reuse && previous?.mediaLoaded);
  const unchangedPlaces =
    previous?.couple.id === cid &&
    previous.members.some((m) => m.user_id === uid) &&
    couple.places_revision != null &&
    previous.couple.places_revision === couple.places_revision;
  const unchangedLinks =
    previous?.couple.id === cid &&
    previous.members.some((m) => m.user_id === uid) &&
    couple.links_revision != null &&
    previous.couple.links_revision === couple.links_revision;
  async function album() {
    if (previous && reuse && previous.mediaLoaded === mediaLoaded)
      return { media: previous.media, mediaIndex: previous.mediaIndex };
    if (mediaLoaded) {
      const media = await rows<Space["media"][number]>("media");
      return { media, mediaIndex: media };
    }
    // No originals, captions or signed URLs on the home screen. Recompute
    // groups from this compact index when a plan moves or midnight passes.
    const mediaIndex = await rows<Space["mediaIndex"][number]>(
      "media",
      "id,plan_id,mime,thumbnail_path",
    );
    return { media: [], mediaIndex };
  }
  const [
    members,
    plans,
    { media, mediaIndex },
    moments,
    wishes,
    songs,
    goals,
    entries,
    answers,
    places,
    placeReviews,
    placeMedia,
    placePlanLinks,
  ] = await Promise.all([
    rows<Member>("members"),
    rows<Space["plans"][number]>("plans"),
    album(),
    rows<Space["moments"][number]>("moments"),
    rows<Space["wishes"][number]>("wishes"),
    rows<Space["songs"][number]>("songs"),
    rows<Space["goals"][number]>("goals"),
    rows<Space["entries"][number]>("goal_entries"),
    rows<Space["answers"][number]>("answers"),
    // A local client connected to a pre-map schema can still open the diary.
    couple.places_revision == null
      ? []
      : unchangedPlaces
        ? previous.places
        : rows<Space["places"][number]>("places"),
    couple.places_revision == null
      ? []
      : unchangedPlaces
        ? previous.placeReviews
        : rows<Space["placeReviews"][number]>("place_reviews"),
    couple.links_revision == null
      ? []
      : unchangedLinks
        ? previous.placeMedia
        : rows<Space["placeMedia"][number]>("place_media"),
    couple.links_revision == null
      ? []
      : unchangedLinks
        ? previous.placePlanLinks
        : rows<Space["placePlanLinks"][number]>("place_plan_links"),
  ]);
  plans.sort((a, b) => b.created_at.localeCompare(a.created_at));
  if (!unchangedPlaces)
    places.sort((a, b) => b.created_at.localeCompare(a.created_at));
  return {
    couple,
    mediaLoaded,
    members,
    plans,
    media,
    mediaIndex,
    placeMedia,
    placePlanLinks,
    linkedPlans: unchangedLinks
      ? previous.linkedPlans
      : indexLinkedPlans(placeMedia, placePlanLinks),
    moments,
    wishes,
    songs,
    goals,
    entries,
    answers,
    places,
    placeReviews,
  };
}
export const bucket = () => db().storage.from("saitnal-media");
export async function uploadFile(
  file: File,
  cid: string,
  uid: string,
  retryId?: string,
) {
  const { mime, extension } = mediaType(file);
  const path = [
    cid,
    uid,
    (retryId ?? crypto.randomUUID()) + "." + extension,
  ].join("/");
  const result = await bucket().upload(path, file, {
    contentType: mime,
    upsert: false,
  });
  // A lost upload response can leave the object in Storage. Only reuse the
  // random path assigned to this exact file by the current upload form.
  if (
    result.error &&
    !(retryId && /already exists|duplicate/i.test(result.error.message))
  ) {
    throw new Error(result.error.message);
  }
  return { path, mime };
}
