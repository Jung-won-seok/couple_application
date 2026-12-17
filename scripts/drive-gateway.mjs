import { createServer } from "node:http";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { driveGateway } from "../lib/server/driveGateway.ts";
import { localDriveConfig } from "../lib/server/driveLocal.ts";
import { reconcileBudget } from "../lib/server/budget.ts";

const config = localDriveConfig();
const handle = await driveGateway({
  ...config,
  secret: process.env.SAITNAL_LOGIN_SECRET || "",
});
await reconcileBudget();
const server = createServer(async (req, res) => {
  try {
    if (
      req.headers.host !== "127.0.0.1:" + config.port ||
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
  console.log("Local mock media gateway ready."),
);
