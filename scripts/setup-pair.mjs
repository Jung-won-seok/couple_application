import { pathToFileURL } from "node:url";
import { loginToken, pinCredentials, validPin } from "../lib/pin.ts";

// Use only a server-side Auth admin client. Neither the admin key nor a
// bootstrap password is needed by the running application.
function requireValue(env, name) {
  const value = env[name]?.trim();
  if (!value) throw new Error(name + " 값을 설정해 주세요.");
  return value;
}

export async function checkAuthSettings(env, request = fetch) {
  const url = new URL(requireValue(env, "NEXT_PUBLIC_SUPABASE_URL"));
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if (url.protocol !== "https:" && !(local && url.protocol === "http:")) {
    throw new Error("Supabase HTTPS 주소를 확인해 주세요.");
  }
  const response = await request(new URL("/auth/v1/settings", url), {
    headers: { apikey: requireValue(env, "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY") },
    redirect: "error",
    signal: AbortSignal.timeout(15000),
  });
  if (!response.ok) throw new Error("Supabase Auth 설정을 읽지 못했어요.");
  const settings = await response.json();
  if (settings.disable_signup !== true || settings.external?.anonymous_users !== false) {
    throw new Error("Supabase Auth에서 신규 가입과 익명 로그인을 모두 꺼 주세요.");
  }
  if (!settings.external?.email) {
    throw new Error("비밀번호 인증을 위해 Supabase Auth의 Email 제공자를 켜 주세요.");
  }
}

async function findAccounts(admin, people) {
  for (let page = 1; ; page++) {
    const { data, error } = await admin.listUsers({ page, perPage: 100 });
    if (error) throw new Error("Auth 계정 목록을 읽지 못했어요. 관리자 키를 확인해 주세요.");
    for (const user of data.users) {
      const person = people.find((p) => p.email === user.email?.toLowerCase());
      if (!person) continue;
      const marker = user.app_metadata?.saitnal_member;
      // Never adopt an arbitrary pre-existing user just because their
      // address happens to match. Only Auth admins can set app_metadata.
      if (!user.email_confirmed_at || (marker && marker !== person.role) ||
          (person.uid ? user.id !== person.uid : marker !== person.role)) {
        throw new Error(person.role + " 계정의 인증 상태와 기존 Auth UID를 확인해 주세요.");
      }
      person.id = user.id;
    }
    if (data.users.length < 100) break;
  }
}

export async function provisionPair(client, env) {
  const people = ["WONSEOK", "YANA"].map((role) => ({
    role,
    email: requireValue(env, "SAITNAL_" + role + "_EMAIL").toLowerCase(),
    uid: env["SAITNAL_" + role + "_UID"]?.trim(),
    password: env["SAITNAL_" + role + "_PASSWORD"],
  }));
  const [wonseok, yana] = people;
  if (wonseok.email === yana.email) throw new Error("두 계정에 서로 다른 식별자가 필요해요.");
  await findAccounts(client.auth.admin, people);

  // Validate both entries before creating the first account. A lost network
  // response is retried by rerunning this script, preserving the original UID.
  for (const person of people) {
    if (person.id) continue;
    if (person.uid) throw new Error(person.role + " 기존 계정의 식별자와 UID를 확인해 주세요.");
    if (!person.password || person.password.length < 12) {
      throw new Error(person.role + " 신규 비밀번호를 12자 이상으로 설정해 주세요.");
    }
  }
  if (!wonseok.id && !yana.id && wonseok.password === yana.password) {
    throw new Error("두 계정은 서로 다른 비밀번호를 사용해 주세요.");
  }
  const { data: members, error } = await client.from("members").select("user_id,couple_id");
  if (error) throw new Error("멤버 목록을 읽지 못했어요. DB 마이그레이션을 확인해 주세요.");
  const ids = new Set(people.map((p) => p.id).filter(Boolean));
  const rooms = new Set(members.filter((m) => ids.has(m.user_id)).map((m) => m.couple_id));
  if ((members.length && rooms.size !== 1) ||
      members.some((m) => rooms.has(m.couple_id) && !ids.has(m.user_id))) {
    throw new Error("두 계정과 기존 공간의 멤버 구성이 일치하는지 확인해 주세요.");
  }
  for (const person of people) {
    if (person.id) continue;
    const created = await client.auth.admin.createUser({
      email: person.email,
      password: person.password,
      email_confirm: true,
      app_metadata: { saitnal_member: person.role },
    });
    if (created.error || !created.data.user) {
      throw new Error(person.role + " 계정을 생성하지 못했어요. Auth 설정을 확인하고 다시 실행해 주세요.");
    }
    person.id = created.data.user.id;
  }
  const result = await client.rpc("setup_saitnal_pair", {
    wonseok: wonseok.id,
    yana: yana.id,
  });
  if (result.error || !result.data) {
    throw new Error("공간 설정에 실패했어요. 마이그레이션과 기존 멤버의 UID를 확인한 뒤 다시 실행해 주세요.");
  }
}

export async function provisionPinPair(client, env) {
  const secret = requireValue(env, "SAITNAL_LOGIN_SECRET");
  const token = loginToken(secret);
  const first = env.SAITNAL_WONSEOK_PIN;
  const second = env.SAITNAL_YANA_PIN;
  if (!validPin(first) || !validPin(second) || first === second) {
    throw new Error("서로 다른 네 자리 PIN 두 개를 설정해 주세요.");
  }
  const wonseok = pinCredentials(secret, "wonseok", first);
  const yana = pinCredentials(secret, "yana", second);
  await provisionPair(client, {
    SAITNAL_WONSEOK_EMAIL: wonseok.email,
    SAITNAL_WONSEOK_PASSWORD: wonseok.password,
    SAITNAL_YANA_EMAIL: yana.email,
    SAITNAL_YANA_PASSWORD: yana.password,
  });
  const { data, error } = await client.rpc("setup_saitnal_login", { token });
  if (error || data !== true) {
    throw new Error("로그인 시도 제한을 설정하지 못했어요. 마이그레이션과 로그인 키를 확인해 주세요.");
  }
}

async function main() {
  const env = process.env;
  const key = requireValue(env, "SUPABASE_SECRET_KEY");
  await checkAuthSettings(env);
  const { createClient } = await import("@supabase/supabase-js");
  const client = createClient(env.NEXT_PUBLIC_SUPABASE_URL, key, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
  await provisionPinPair(client, env);
  console.log("원석과 야나의 계정, 공간 및 로그인 시도 제한을 확인했어요.");
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(() => {
    console.error("초기화에 실패했어요. 인증 설정, 환경변수와 마이그레이션을 확인해 주세요.");
    process.exitCode = 1;
  });
}
