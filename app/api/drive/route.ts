import {
  boundedJSON,
  localDriveConfig,
  privateJSON,
} from "../../../lib/server/driveLocal.ts";
import { MediaError, requireMedia } from "../../../lib/server/r2.ts";

export const runtime = "nodejs";

// Only bounded commands cross the web server. The localhost emulator
// verifies the bearer with Supabase on every command and data request.
export async function POST(request: Request) {
  try {
    const site = request.headers.get("sec-fetch-site");
    requireMedia(!site || site === "same-origin", 403);
    const authorization = request.headers.get("authorization") || "";
    requireMedia(/^Bearer [^\s]{1,8185}$/.test(authorization), 401);
    const config = localDriveConfig();
    const body = await boundedJSON(request);
    const result = await fetch(config.endpoint + "/control", {
      method: "POST",
      headers: { authorization, "content-type": "application/json" },
      body: JSON.stringify(body),
      redirect: "error",
      cache: "no-store",
    });
    return privateJSON(await result.json(), result.status);
  } catch (e) {
    return privateJSON(
      { error: "unavailable" },
      e instanceof MediaError ? e.status : e instanceof SyntaxError ? 400 : 503,
    );
  }
}
