import { setTimeout as pause } from "node:timers/promises";
import { localDriveConfig } from "../lib/server/driveLocal.ts";
import { hybridWorker } from "../lib/server/hybrid.ts";

const worker = await hybridWorker(localDriveConfig());
const once = process.argv.includes("--once");
let stop = false;
for (const signal of ["SIGINT", "SIGTERM"])
  process.on(signal, () => {
    stop = true;
  });
do {
  try {
    const event = await worker.runOnce();
    if (event) {
      console.log(event.job, event.status);
      if (once && event.status !== "done") process.exitCode = 1;
    } else if (!once) await pause(2500);
  } catch {
    console.error(
      "Media queue unavailable. Check the private worker and database.",
    );
    if (once) process.exitCode = 1;
    else await pause(30_000);
  }
} while (!once && !stop);
