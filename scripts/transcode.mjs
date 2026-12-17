// Standalone local encoder. The album queue uses the same function after reserving quota.
import { transcode } from "../lib/server/transcode.ts";

const [input, output, kind, cap] = process.argv.slice(2);
if (
  !input ||
  !output ||
  !["poster", "playback"].includes(kind) ||
  !/^[1-9]\d*$/.test(cap ?? "")
) {
  console.error(
    "Usage: node scripts/transcode.mjs <input> <new-output> <poster|playback> <maxBytes>",
  );
  process.exitCode = 2;
} else {
  try {
    const result = await transcode(input, output, kind, Number(cap));
    console.log(JSON.stringify(result));
  } catch (error) {
    const reason = /^(ffmpeg|ffprobe|worker|invalid_worker)_[a-z_]+$/.test(
      error.message,
    )
      ? error.message
      : "worker_failed";
    console.error(reason);
    process.exitCode = 1;
  }
}
