import { createClient } from "@supabase/supabase-js";
import {
  readSearchResults,
  searchRequest,
} from "../../../../lib/localSearch.ts";

const reply = (status: number, data: unknown = {}) =>
  Response.json(data, {
    status,
    headers: { "Cache-Control": "private, no-store", Vary: "Authorization" },
  });
export async function POST(request: Request) {
  const site = request.headers.get("sec-fetch-site");
  if (site && site !== "same-origin") return reply(403);
  if (request.headers.get("content-type")?.split(";")[0] !== "application/json")
    return reply(415);
  if (Number(request.headers.get("content-length")) > 2048) return reply(413);
  const auth = request.headers.get("authorization");
  if (!auth?.startsWith("Bearer ") || auth.length > 8192) return reply(401);
  const { query } = (await request.json().catch(() => null)) ?? {};
  if (typeof query !== "string" || !query.trim() || query.length > 80)
    return reply(400);
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL,
    key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  const id = process.env.NAVER_SEARCH_CLIENT_ID,
    secret = process.env.NAVER_SEARCH_CLIENT_SECRET;
  if (!url || !key || !id || !secret) return reply(503);
  try {
    const client = createClient(url, key, {
      global: { headers: { Authorization: auth } },
      auth: {
        persistSession: false,
        autoRefreshToken: false,
        detectSessionInUrl: false,
      },
    });
    const {
      data: { user },
      error,
    } = await client.auth.getUser(auth.slice(7));
    if (error || !user) return reply(401);
    const membership = await client
      .from("members")
      .select("slot")
      .eq("user_id", user.id)
      .maybeSingle();
    if (membership.error || ![1, 2].includes(membership.data?.slot))
      return reply(403);
    const res = await fetch(searchRequest(query.trim()), {
      cache: "no-store",
      redirect: "error",
      headers: { "X-NCP-APIGW-API-KEY-ID": id, "X-NCP-APIGW-API-KEY": secret },
      signal: AbortSignal.any([request.signal, AbortSignal.timeout(6000)]),
    });
    if (!res.ok) return reply(res.status === 429 ? 429 : 502);
    return reply(200, { items: readSearchResults(await res.json()) });
  } catch {
    return reply(502);
  }
}
