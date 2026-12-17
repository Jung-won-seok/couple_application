import {
  createCipheriv,
  createDecipheriv,
  createECDH,
  createHash,
  createPrivateKey,
  randomBytes,
  sign,
} from "node:crypto";
import { createClient } from "@supabase/supabase-js";

export type Channels = {
  email: boolean;
  pushKey?: string;
  subscribed: boolean;
  delivery: {
    id: string;
    channel: "push" | "email";
    result: "sent" | "sending" | "retry" | "failed";
  }[];
};
type Channel = "email" | "push";
type Outcome = "sent" | "retry" | "gone" | "failed";
type Claim = {
  id: string;
  token: string;
  stage: string;
  sealed?: string;
  fingerprint?: string;
};
type Rpc = (
  operation: string,
  input: Record<string, unknown>,
) => Promise<unknown>;

export function alertRpc(account: string): Rpc {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw Error("storage configuration");
  const client = createClient(url, key, {
    auth: {
      autoRefreshToken: false,
      persistSession: false,
      detectSessionInUrl: false,
    },
  });
  return async (operation, input) => {
    const { data, error } = await client.rpc("storage_alerts", {
      operation,
      input: { ...input, account },
    });
    if (error) throw Error("alert store");
    return data;
  };
}

// No notification content, subscription keys, API tokens or private URLs in DB logs.
// The only registration value kept is the endpoint sealed under a distinct key.
function safeEndpoint(raw: unknown) {
  if (typeof raw !== "string" || raw.length > 2500) throw Error("endpoint");
  const url = new URL(raw);
  if (
    url.protocol !== "https:" ||
    url.port ||
    url.username ||
    url.password ||
    url.hash ||
    !(
      /^[-a-z0-9]+\.push\.apple\.com$/.test(url.hostname) ||
      (url.hostname === "fcm.googleapis.com" &&
        url.pathname.startsWith("/fcm/send/")) ||
      url.hostname === "updates.push.services.mozilla.com"
    )
  )
    throw Error("endpoint");
  return url;
}
function vapidConfig(env: NodeJS.ProcessEnv) {
  if (
    env.SAITNAL_ALERT_DELIVERY !== "enabled" ||
    env.SAITNAL_DRIVE_MOCK === "1"
  )
    return;
  const contact = env.SAITNAL_PUSH_CONTACT;
  const seal = Buffer.from(env.SAITNAL_PUSH_SEAL_KEY ?? "", "base64url");
  const secret = Buffer.from(env.SAITNAL_PUSH_VAPID_PRIVATE ?? "", "base64url");
  if (
    !contact?.match(/^mailto:[^\s@]+@[^\s@]+$/) ||
    seal.length !== 32 ||
    secret.length !== 32 ||
    secret.equals(seal)
  )
    return;
  try {
    const key = createECDH("prime256v1");
    key.setPrivateKey(secret);
    const pub = key.getPublicKey();
    return {
      contact,
      seal,
      pub: pub.toString("base64url"),
      key: createPrivateKey({
        format: "jwk",
        key: {
          kty: "EC",
          crv: "P-256",
          d: secret.toString("base64url"),
          x: pub.subarray(1, 33).toString("base64url"),
          y: pub.subarray(33).toString("base64url"),
        },
      }),
    };
  } catch {
    return;
  }
}
function canMail(env: NodeJS.ProcessEnv) {
  return !!(
    env.SAITNAL_ALERT_DELIVERY === "enabled" &&
    env.SAITNAL_DRIVE_MOCK !== "1" &&
    env.RESEND_API_KEY &&
    env.SAITNAL_ALERT_FROM &&
    env.SAITNAL_ALERT_EMAIL
  );
}
export async function channelSettings(
  rpc: Rpc,
  owner: string,
  action: "status" | "subscribe" | "unsubscribe",
  endpoint?: unknown,
  env: NodeJS.ProcessEnv = process.env,
): Promise<Channels> {
  const vapid = vapidConfig(env);
  const input: Record<string, unknown> = { owner };
  if (action === "subscribe") {
    if (!vapid) throw Error("push disabled");
    const address = safeEndpoint(endpoint).href;
    const iv = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", vapid.seal, iv);
    const ciphertext = Buffer.concat([cipher.update(address), cipher.final()]);
    input.fingerprint = createHash("sha256").update(address).digest("hex");
    input.sealed = Buffer.concat([
      iv,
      cipher.getAuthTag(),
      ciphertext,
    ]).toString("base64url");
  }
  const { subscribed, delivery } = (await rpc(action, input)) as Channels;
  return { email: canMail(env), pushKey: vapid?.pub, subscribed, delivery };
}

// Apple's service permits an empty payload. The worker immediately shows a
// fixed message, so no album data is shared with the push provider.
const tickets = new Map<string, { token: string; until: number }>();
function authorization(
  origin: string,
  config: NonNullable<ReturnType<typeof vapidConfig>>,
) {
  const now = Math.floor(Date.now() / 1000);
  const key = [origin, config.contact, config.pub].join("|");
  const cached = tickets.get(key);
  if (cached && cached.until > now) return cached.token;
  const encode = (data: object) =>
    Buffer.from(JSON.stringify(data)).toString("base64url");
  const payload =
    encode({ typ: "JWT", alg: "ES256" }) +
    "." +
    encode({ aud: origin, exp: now + 7200, sub: config.contact });
  const signature = sign("sha256", Buffer.from(payload), {
    key: config.key,
    dsaEncoding: "ieee-p1363",
  });
  const token =
    "vapid t=" +
    payload +
    "." +
    signature.toString("base64url") +
    ", k=" +
    config.pub;
  tickets.set(key, { token, until: now + 3600 });
  return token;
}
const descriptions: Record<string, string> = {
  warning: "사용량이 경고 기준에 도달했어요.",
  blocked: "일부 저장소 작업이 중단됐어요.",
  projected: "한도를 지키기 위해 새 요청을 중단했어요.",
  failure: "사용량이나 진행 중인 작업을 다시 확인해 주세요.",
  recovered: "저장소 상태가 회복됐어요.",
};
async function send(
  channel: Channel,
  claim: Claim,
  env: NodeJS.ProcessEnv,
  post: typeof fetch,
): Promise<Outcome> {
  const options: RequestInit = {
    method: "POST",
    redirect: "error",
    cache: "no-store",
    signal: AbortSignal.timeout(8000),
  };
  let response: Response;
  if (channel === "push") {
    const config = vapidConfig(env);
    if (!config || !claim.sealed) return "failed";
    const raw = Buffer.from(claim.sealed, "base64url");
    const cipher = createDecipheriv(
      "aes-256-gcm",
      config.seal,
      raw.subarray(0, 12),
    );
    cipher.setAuthTag(raw.subarray(12, 28));
    const endpoint = safeEndpoint(
      Buffer.concat([cipher.update(raw.subarray(28)), cipher.final()]).toString(
        "utf8",
      ),
    );
    response = await post(endpoint.href, {
      ...options,
      headers: {
        Authorization: authorization(endpoint.origin, config),
        TTL: "900",
        Urgency: claim.stage === "blocked" ? "high" : "normal",
        Topic: claim.id.replaceAll("-", "").slice(0, 32),
      },
    });
    if (response.status === 404 || response.status === 410) return "gone";
  } else {
    response = await post("https://api.resend.com/emails", {
      ...options,
      headers: {
        Authorization: "Bearer " + env.RESEND_API_KEY,
        "Content-Type": "application/json",
        "Idempotency-Key": "saitnal-storage/" + claim.id,
      },
      body: JSON.stringify({
        from: env.SAITNAL_ALERT_FROM,
        to: [env.SAITNAL_ALERT_EMAIL],
        subject: "사잇날 저장소 알림",
        text:
          (descriptions[claim.stage] ?? "새 저장소 알림이 있어요.") +
          " 우리 → 설정 → 저장소 관리에서 확인해 주세요.",
      }),
    });
  }
  if (response.ok) return "sent";
  return response.status === 429 || response.status >= 500 ? "retry" : "failed";
}

export async function dispatchAlerts(
  rpc: Rpc,
  env: NodeJS.ProcessEnv = process.env,
  post: typeof fetch = fetch,
) {
  const summary = { sent: 0, failed: 0 };
  async function drain(channel: Channel) {
    for (let i = 0; i < 10; i++) {
      const claim = (await rpc("claim", { channel })) as Claim | null;
      if (!claim) break;
      let result: Outcome;
      try {
        result = await send(channel, claim, env, post);
      } catch {
        // Resend deduplicates by event id. A timed-out web push may already
        // have reached the phone, so avoid blindly resending it.
        result = channel === "email" ? "retry" : "failed";
      }
      await rpc("finish", {
        channel,
        id: claim.id,
        token: claim.token,
        fingerprint: claim.fingerprint,
        result,
      });
      if (result === "sent") summary.sent++;
      else summary.failed++;
    }
  }
  await Promise.all([
    canMail(env) && drain("email"),
    vapidConfig(env) && drain("push"),
  ]);
  return summary;
}
