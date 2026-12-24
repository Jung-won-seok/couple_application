import { createServer } from "node:http";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { driveGateway } from "../lib/server/driveGateway.ts";
import { gatewayConfig } from "../lib/server/driveLocal.ts";
import { googleConfig } from "../lib/server/googleDrive.ts";

const config = gatewayConfig();
const handle = await driveGateway({
  ...config,
  cloud: config.mock ? undefined : googleConfig(config),
  secret: process.env.SAITNAL_DRIVE_SECRET || "",
});

const server = createServer(async (req, res) => {
  try {
    if (
      req.headers.host !== new URL(config.endpoint).host ||
      !req.url?.startsWith("/") ||
      req.url.startsWith("//")
    ) {
      res.writeHead(400).end();
      return;
    }
    const request = new Request(config.endpoint + req.url, {
      method: req.method,
      headers: req.headers,
      ...(["POST", "PUT"].includes(req.method)
        ? { body: Readable.toWeb(req), duplex: "half" }
        : {}),
    });
    const response = await handle(request);
    res.writeHead(response.status, Object.fromEntries(response.headers));
    if (response.body) await pipeline(Readable.fromWeb(response.body), res);
    else res.end();
  } catch {
    if (!res.headersSent) res.writeHead(503);
    res.end();
  }
});
server.listen(config.port, "127.0.0.1", () =>
  console.log("Private media gateway ready."),
);
