import { setTimeout as pause } from "node:timers/promises";
import { budgetAccount, reconcileBudget } from "../lib/server/budget.ts";
import { cleanPlayback } from "../lib/server/hybrid.ts";
import { alertRpc, dispatchAlerts } from "../lib/server/alerts.ts";

const watch = process.argv.includes("--watch");
do {
  let failed = false;
  try {
    const snapshot = await reconcileBudget();
    if (snapshot.stale) failed = true;
    else if (snapshot.purge) await cleanPlayback(false);
  } catch {
    failed = true;
  }
  // Failed synchronization or a failed cleanup must not skip delivery.
  try {
    const result = await dispatchAlerts(alertRpc(budgetAccount()));
    if (result.failed) failed = true;
  } catch {
    failed = true;
  }
  if (failed)
    console.error(
      "Storage monitor needs attention. Check the administrator dashboard.",
    );
  else console.log("Storage monitor completed.");
  if (!watch) {
    process.exitCode = failed ? 1 : 0;
    break;
  }
  await pause(60_000);
} while (watch);
