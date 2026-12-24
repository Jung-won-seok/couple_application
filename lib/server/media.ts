import { createClient } from "@supabase/supabase-js";
import { requireMedia } from "./mediaGuard.ts";
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const isId = (s: unknown): s is string => typeof s === "string" && uuid.test(s);
const options = {
  persistSession: false,
  autoRefreshToken: false,
  detectSessionInUrl: false,
};

export async function membership(token: string) {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  requireMedia(url && key, 503);
  const client = createClient(url, key, {
    auth: options,
    global: { headers: { Authorization: "Bearer " + token } },
  });
  const {
    data: { user },
    error,
  } = await client.auth.getUser(token);
  requireMedia(!error && user && isId(user.id), 401);
  const member = await client
    .from("members")
    .select("couple_id,slot")
    .eq("user_id", user.id)
    .maybeSingle();
  const room = member.data?.couple_id;
  requireMedia(
    !member.error && isId(room) && [1, 2].includes(member.data?.slot),
    403,
  );
  return {
    client,
    owner: user.id,
    room,
    url,
    slot: member.data!.slot as 1 | 2,
  };
}
