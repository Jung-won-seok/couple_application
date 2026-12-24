// Isolate the loopback simulator from the private HTTPS media service.
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import { MediaError, requireMedia } from "./mediaGuard.ts";

export function localDriveConfig() {
  const root = process.env.SAITNAL_DRIVE_DIRECTORY || "";
  const origin = process.env.SAITNAL_DRIVE_ORIGIN || "http://127.0.0.1:3000";
  const port = Number(process.env.SAITNAL_DRIVE_PORT || 8792);
  const local = /^http:\/\/(?:127\.0\.0\.1|localhost):\d{1,5}$/;
  const within = relative(process.cwd(), resolve(root));
  requireMedia(
    process.env.SAITNAL_DRIVE_MOCK === "1" &&
      !process.env.VERCEL &&
      local.test(process.env.NEXT_PUBLIC_SUPABASE_URL || "") &&
      local.test(origin) &&
      Number.isInteger(port) &&
      port > 1023 &&
      port <= 65535 &&
      isAbsolute(root) &&
      !/^[\\/]{2}/.test(root) &&
      (within === ".." || within.startsWith(".." + sep) || isAbsolute(within)),
    503,
  );
  return {
    origin,
    port,
    endpoint: "http://127.0.0.1:" + port,
    root: join(root, "saitnal-private-v1"),
  };
}

export function gatewayAddress() {
  if (process.env.SAITNAL_DRIVE_MOCK === "1")
    return localDriveConfig().endpoint;
  return httpsOrigin(process.env.SAITNAL_DRIVE_GATEWAY);
}
export function httpsOrigin(value?: string) {
  requireMedia(
    value &&
      /^https:\/\/[a-z0-9.-]+(:[0-9]+)?$/.test(value) &&
      new URL(value).origin === value,
    503,
  );
  return value;
}
export function gatewayConfig() {
  if (process.env.SAITNAL_DRIVE_MOCK === "1")
    return { ...localDriveConfig(), mock: true };
  const base = process.env.SAITNAL_DRIVE_DIRECTORY || "";
  const within = relative(process.cwd(), resolve(base));
  const port = Number(process.env.SAITNAL_DRIVE_PORT || 8792);
  requireMedia(
    process.env.SAITNAL_DRIVE_POLICY_CONFIRMED === "1" &&
      isAbsolute(base) &&
      (within.startsWith(".." + sep) || isAbsolute(within)) &&
      Number.isInteger(port) &&
      port > 1023 &&
      port <= 65535,
    503,
  );
  const endpoint = gatewayAddress();
  const origin = httpsOrigin(process.env.SAITNAL_DRIVE_ORIGIN);
  requireMedia(origin !== endpoint, 503);
  return {
    root: join(base, "saitnal-google-v1"),
    endpoint,
    origin,
    port,
    mock: false,
  };
}

export async function boundedJSON(request: Request) {
  const max = 32 * 1024;
  requireMedia(
    request.headers.get("content-type")?.split(";")[0] === "application/json",
    415,
  );
  requireMedia(Number(request.headers.get("content-length")) <= max, 413);
  const reader = request.body?.getReader();
  requireMedia(reader);
  const parts: Uint8Array[] = [];
  let length = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if ((length += value.length) > max) {
      await reader.cancel();
      throw new MediaError(413);
    }
    parts.push(value);
  }
  const body = JSON.parse(Buffer.concat(parts).toString("utf8"));
  requireMedia(body && typeof body === "object" && !Array.isArray(body));
  return body as Record<string, unknown>;
}

export function privateJSON(result: unknown, status = 200) {
  return Response.json(result, {
    status,
    headers: {
      "Cache-Control": "private, no-store",
      Vary: "Authorization",
      "Referrer-Policy": "no-referrer",
    },
  });
}
