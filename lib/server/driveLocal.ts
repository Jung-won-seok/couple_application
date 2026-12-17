// A localhost sandbox, deliberately not a Google OAuth implementation.
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import { MediaError, requireMedia } from "./r2.ts";

export function localDriveConfig() {
  const root = process.env.SAITNAL_DRIVE_DIRECTORY || "";
  const origin = process.env.SAITNAL_DRIVE_ORIGIN || "http://127.0.0.1:3000";
  const port = Number(process.env.SAITNAL_DRIVE_PORT || 8792);
  const local = /^http:\/\/(?:127\.0\.0\.1|localhost):\d{1,5}$/;
  const within = relative(process.cwd(), resolve(root));
  requireMedia(
    process.env.SAITNAL_DRIVE_MOCK === "1" &&
      !process.env.VERCEL &&
      !process.env.R2_ACCOUNT_ID &&
      !process.env.R2_ACCESS_KEY_ID &&
      !process.env.R2_SECRET_ACCESS_KEY &&
      !process.env.R2_ANALYTICS_TOKEN &&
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
