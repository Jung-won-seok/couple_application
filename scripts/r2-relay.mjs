// Run behind a trusted HTTPS reverse proxy with access logging, request
// buffering, redirects and upstream automatic retries disabled.
import { pathToFileURL } from "node:url";
import { createServer } from "node:http";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { relayConfig } from "../lib/server/r2Grant.ts";
import { relay } from "../lib/server/r2Relay.ts";

export function createRelayServer() {
  const { base } = relayConfig();
  return createServer({ requestTimeout: 610_000 }, async (req, res) => {
    const controller = new AbortController();
    res.on("close", () => controller.abort());
    try {
      if (
        !req.url?.startsWith("/v1/media?") ||
        req.headers["transfer-encoding"]
      )
        throw new Error();
      const request = new Request(base + req.url, {
        method: req.method,
        headers: req.headers,
        ...(req.method === "PUT" && {
          body: Readable.toWeb(req),
          duplex: "half",
        }),
        signal: controller.signal,
      });
      const response = await relay(request);
      res.writeHead(response.status, Object.fromEntries(response.headers));
      if (!response.body) {
        req.resume();
        res.end();
        return;
      }
      await pipeline(Readable.fromWeb(response.body), res);
    } catch {
      if (!res.headersSent)
        res.writeHead(400, { "Cache-Control": "private, no-store" });
      res.end();
    }
  });
}

if (
  process.argv[1] &&
  pathToFileURL(process.argv[1]).href === import.meta.url
) {
  const port = Number(process.env.R2_RELAY_PORT ?? 8791);
  if (!Number.isInteger(port) || port < 1 || port > 65535)
    throw new Error("Invalid relay port");
  createRelayServer().listen(port, "127.0.0.1", () =>
    console.info("Private R2 relay listening on loopback."),
  );
}
