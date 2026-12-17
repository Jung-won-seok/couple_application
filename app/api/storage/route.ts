import { membership } from "../../../lib/server/media.ts";
import { MediaError, requireMedia } from "../../../lib/server/r2.ts";
import { boundedJSON, privateJSON } from "../../../lib/server/driveLocal.ts";
import {
  budget,
  budgetAccount,
  BudgetError,
  reconcileBudget,
} from "../../../lib/server/budget.ts";
import { cleanPlayback } from "../../../lib/server/hybrid.ts";
import { alertRpc, channelSettings } from "../../../lib/server/alerts.ts";

export const runtime = "nodejs";

export async function POST(request: Request) {
  try {
    const site = request.headers.get("sec-fetch-site");
    requireMedia(!site || site === "same-origin", 403);
    const auth = request.headers.get("authorization");
    requireMedia(
      auth &&
        auth.startsWith("Bearer ") &&
        auth.length > 7 &&
        auth.length <= 8192,
      401,
    );
    const body = await boundedJSON(request);
    const action = body.action;
    requireMedia(
      action === "status" ||
        action === "refresh" ||
        action === "clean" ||
        action === "subscribe" ||
        action === "unsubscribe",
    );
    requireMedia(
      Object.keys(body).every(
        (key) =>
          key === "action" || (key === "endpoint" && action === "subscribe"),
      ),
    );
    const { owner, slot } = await membership(auth.slice(7));
    requireMedia(slot === 1, 403);
    // The private pair is checked again in DB before any manual action.
    let snapshot = await budget("admin", { owner });
    let removed = 0;
    if (action === "refresh") {
      await reconcileBudget();
      snapshot = await budget("admin", { owner });
    } else if (action === "clean") {
      removed = await cleanPlayback(true);
      snapshot = await budget("admin", { owner });
    }
    const channels = await channelSettings(
      alertRpc(budgetAccount()),
      owner,
      action === "subscribe" || action === "unsubscribe" ? action : "status",
      body.endpoint,
    );
    return privateJSON({ snapshot, channels, removed });
  } catch (error) {
    // The service response may have contained a push endpoint or an access token.
    return privateJSON(
      {},
      error instanceof MediaError || error instanceof BudgetError
        ? error.status
        : error instanceof SyntaxError
          ? 400
          : 503,
    );
  }
}
