import { BudgetError } from "./budget.ts";
import { membership, registeredPath, stagePart } from "./media.ts";
import { MediaError, r2Store, requireMedia } from "./r2.ts";
import { openGrant, relayConfig } from "./r2Grant.ts";

// The standalone process calls this Fetch handler directly. No R2 URL,
// provider metadata, cookies or signed headers are forwarded to the app.
export async function relay(request: Request): Promise<Response> {
  const headers = new Headers({
    "Cache-Control": "private, no-store",
    "Referrer-Policy": "no-referrer",
    "X-Content-Type-Options": "nosniff",
    "Content-Security-Policy": "default-src 'none'; sandbox",
    Vary: "Origin",
  });
  try {
    const { app } = relayConfig();
    const origin = request.headers.get("origin");
    requireMedia(!origin || origin === app, 403);
    headers.set("Access-Control-Allow-Origin", app);
    headers.set(
      "Access-Control-Expose-Headers",
      "ETag, Content-Length, Content-Range, Accept-Ranges, Content-Disposition",
    );
    if (request.method === "OPTIONS") {
      headers.set("Access-Control-Allow-Methods", "GET, HEAD, PUT, OPTIONS");
      headers.set("Access-Control-Allow-Headers", "Content-Type, Range");
      headers.set("Access-Control-Max-Age", "600");
      return new Response(null, { status: 204, headers });
    }
    const intent = openGrant(request);
    const member = await membership(intent.token);
    if (intent.kind === "stage") {
      requireMedia(request.method === "PUT", 405);
      const upstream = await stagePart(member, intent, request);
      await upstream.body?.cancel();
      const etag = upstream.headers.get("etag");
      if (etag) headers.set("etag", etag);
      return new Response(null, { status: upstream.status, headers });
    }
    requireMedia(request.method === "GET" || request.method === "HEAD", 405);
    const path = await registeredPath(member, intent.id, intent.thumbnail);
    const head = request.method === "HEAD";
    const range = request.headers.get("range");
    const upstream = await r2Store().streamRead(
      path,
      head,
      range,
      request.signal,
    );
    if (
      upstream.ok &&
      !upstream.headers.has("content-encoding") &&
      (!range || head || upstream.status === 206)
    ) {
      for (const name of [
        "content-type",
        "content-length",
        "content-range",
        "accept-ranges",
        "etag",
      ]) {
        const value = upstream.headers.get(name);
        if (value) headers.set(name, value);
      }
      if (intent.download)
        headers.set(
          "Content-Disposition",
          'attachment; filename="' + path.split("/").at(-1) + '"',
        );
      return new Response(head ? null : upstream.body, {
        status: upstream.status,
        headers,
      });
    }
    await upstream.body?.cancel();
    if (upstream.status === 416 && upstream.headers.has("content-range"))
      headers.set("Content-Range", upstream.headers.get("content-range")!);
    throw new MediaError(upstream.ok ? 502 : upstream.status);
  } catch (error) {
    if (error instanceof BudgetError && request.method !== "HEAD")
      return Response.json(
        { reason: error.reason, projected: error.projected, blocked:error.blocked },
        { status: 507, headers },
      );
    const status =
      error instanceof BudgetError
        ? 507
        : error instanceof MediaError
          ? error.status
          : 502;
    return new Response(null, { status, headers });
  }
}
