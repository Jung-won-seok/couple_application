import { createClient } from "@supabase/supabase-js";

const headers = { "Cache-Control": "private, no-store" };
const deny = (status: number) => new Response(null, { status, headers });

export async function POST(request: Request) {
  const source = request.headers.get("sec-fetch-site");
  if (source && source !== "same-origin") return deny(403);
  if (request.headers.get("content-type")?.split(";")[0] !== "application/json")
    return deny(415);
  if (Number(request.headers.get("content-length")) > 8192) return deny(413);

  const body = await request.json().catch(() => null);
  if (
    (body?.person !== "won" && body?.person !== "yana") ||
    typeof body.password !== "string" ||
    !body.password.length ||
    body.password.length > 1024
  )
    return deny(400);

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  const won = process.env.SAITNAL_WONSEOK_EMAIL?.trim();
  const yana = process.env.SAITNAL_YANA_EMAIL?.trim();
  if (!url || !key || !won || !yana || won.toLowerCase() === yana.toLowerCase())
    return deny(503);

  // Keep each password exchange isolated. The signed-in user must also own
  // the selected slot as observed through the same RLS policy as the app.
  try {
    const supabase = createClient(url, key, {
      auth: {
        autoRefreshToken: false,
        persistSession: false,
        detectSessionInUrl: false,
      },
    });
    const { data, error } = await supabase.auth.signInWithPassword({
      email: body.person === "won" ? won : yana,
      password: body.password,
    });
    if (error?.status === 429) return deny(429);
    if (error && (error.status ?? 500) >= 500) return deny(502);
    if (error || !data.session || !data.user) return deny(401);
    const { data: member, error: membershipError } = await supabase
      .from("members")
      .select("slot")
      .eq("user_id", data.user.id)
      .maybeSingle();
    if (membershipError || member?.slot !== (body.person === "won" ? 1 : 2)) {
      await supabase.auth.signOut({ scope: "local" });
      return deny(503);
    }
    const { access_token, refresh_token } = data.session;
    return Response.json({ access_token, refresh_token }, { headers });
  } catch {
    return deny(502);
  }
}
