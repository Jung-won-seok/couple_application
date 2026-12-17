import { BudgetError } from "../../../lib/server/budget.ts";
import { mediaRequest } from "../../../lib/server/media.ts";
import { MediaError, requireMedia } from "../../../lib/server/r2.ts";

export const runtime = "nodejs";
const limit = 32 * 1024;
const reply = (status: number, data: unknown = {}) =>
  Response.json(data, {
    status,
    headers: { "Cache-Control": "private, no-store", Vary: "Authorization" },
  });

// This endpoint accepts only bounded JSON control messages, never media bytes.
async function readBody(request: Request) {
  requireMedia(Number(request.headers.get("content-length")) <= limit, 413);
  const reader = request.body?.getReader();
  requireMedia(reader);
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > limit) {
      await reader.cancel();
      throw new MediaError(413);
    }
    chunks.push(value);
  }
  const body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
  requireMedia(body && typeof body === "object" && !Array.isArray(body));
  return body;
}

export async function POST(request: Request) {
  const site = request.headers.get("sec-fetch-site");
  if (site && site !== "same-origin") return reply(403);
  const auth = request.headers.get("authorization");
  if (!auth?.startsWith("Bearer ") || auth.length <= 7 || auth.length > 8192)
    return reply(401);
  if (request.headers.get("content-type")?.split(";")[0] !== "application/json")
    return reply(415);
  try {
    const body = await readBody(request);
    return reply(200, await mediaRequest(auth.slice(7), body));
  } catch (error) {
    // Upstream errors may contain signed URLs. Never forward or log them.
    if (error instanceof BudgetError)
      return reply(507, { reason: error.reason, projected: error.projected, blocked:error.blocked });
    if (error instanceof MediaError && error.reason)
      return reply(error.status, { reason: error.reason });
    return reply(
      error instanceof MediaError
        ? error.status
        : error instanceof SyntaxError
          ? 400
          : 502,
    );
  }
}
