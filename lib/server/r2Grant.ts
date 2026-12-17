import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { MediaError, requireMedia } from "./r2.ts";

type Grant = { token: string; id: string; thumbnail: boolean } & (
  | { kind: "read"; download: boolean }
  | {
      kind: "stage";
      mime: string;
      total: number;
      part?: number;
      remote?: string;
    }
);

function origin(value?: string) {
  requireMedia(
    value &&
      /^(?:https:\/\/|http:\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?$)/.test(
        value,
      ),
    503,
  );
  const parsed = new URL(value);
  requireMedia(parsed.origin === value, 503);
  return value;
}

// Bound to a single application, R2 namespace and relay. A grant cannot
// authorize an S3 call directly. The relay rechecks authentication and
// membership on every method including HEAD, GET and repeated Ranges.
export function relayConfig() {
  const key = process.env.R2_RELAY_SECRET;
  requireMedia(key && /^[0-9a-f]{64}$/i.test(key), 503);
  const base = origin(process.env.R2_RELAY_URL);
  const app = origin(process.env.R2_RELAY_ALLOW_ORIGIN);
  const aad = Buffer.from(
    JSON.stringify([
      "legacy-v1",
      base,
      app,
      process.env.R2_ACCOUNT_ID,
      process.env.R2_BUCKET,
      process.env.NEXT_PUBLIC_SUPABASE_URL,
    ]),
  );
  return { base, app, aad, key: Buffer.from(key, "hex") };
}

export function grant(input: Grant) {
  const { base, key, aad } = relayConfig();
  const expires = Date.now() + 600_000;
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(aad);
  const ciphertext = cipher.update(JSON.stringify({ ...input, expires }));
  const sealed = Buffer.concat([
    iv,
    ciphertext,
    cipher.final(),
    cipher.getAuthTag(),
  ]);
  return {
    url: base + "/v1/media?grant=" + sealed.toString("base64url"),
    expires,
    headers: input.kind === "stage" ? { "content-type": input.mime } : {},
  };
}

export function openGrant(request: Request): Grant {
  const { key, aad, app } = relayConfig();
  const url = new URL(request.url);
  const raw = url.searchParams.get("grant");
  const caller = request.headers.get("origin");
  requireMedia(!caller || caller === app, 403);
  requireMedia(
    url.pathname === "/v1/media" &&
      raw &&
      raw.length < 15000 &&
      /^[a-zA-Z0-9_-]+$/.test(raw),
    403,
  );
  try {
    const sealed = Buffer.from(raw, "base64url");
    const decipher = createDecipheriv(
      "aes-256-gcm",
      key,
      sealed.subarray(0, 12),
    );
    decipher.setAAD(aad);
    decipher.setAuthTag(sealed.subarray(-16));
    const payload = Buffer.concat([
      decipher.update(sealed.subarray(12, -16)),
      decipher.final(),
    ]);
    const data = JSON.parse(payload.toString("utf8"));
    requireMedia(data.expires > Date.now(), 403);
    return data;
  } catch {
    throw new MediaError(403);
  }
}
