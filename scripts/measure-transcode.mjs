// No credentials, storage services or user media involved.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { createReadStream } from "node:fs";
import { appendFile, mkdtemp, rm, stat, truncate } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { transcode } from "../lib/server/transcode.ts";

const dir = await mkdtemp(join(tmpdir(), "saitnal-measure-"));
const hash = async (path) => {
  const digest = createHash("sha256");
  for await (const data of createReadStream(path)) digest.update(data);
  return digest.digest("hex");
};

// Exercise the disk emulator at the limit without a GiB-sized buffer or a
// network account. ISO BMFF "free" padding does not change the movie tracks.
async function boundary(original) {
  const { chunk, countOf, disk } = await import("../lib/server/mockMedia.ts");
  const { mediaType } = await import("../lib/upload.ts");
  const size = 1024 ** 3;
  const header = Buffer.alloc(8);
  header.writeUInt32BE(size - (await stat(original)).size);
  header.write("free", 4);
  await appendFile(original, header);
  await truncate(original, size);
  const entry = {
    name: "limit.mov",
    size: (await stat(original)).size,
    type: "video/quicktime",
  };
  assert.equal(mediaType(entry, "drive").mime, entry.type);
  assert.throws(() => mediaType({ ...entry, size: size + 1 }, "drive"));
  const before = await hash(original);
  const store = disk(join(dir, "isolated-drive-fixture"));
  await store.init();
  const job = {
    id: randomUUID(),
    owner: randomUUID(),
    room: randomUUID(),
    size,
    mime: entry.type,
    version: 1,
    connected: true,
    consented: true,
  };
  const parts = [];
  for (let part = 1; part <= countOf(size); part++) {
    const start = (part - 1) * chunk,
      end = part * chunk - 1;
    if (part === 2) {
      await assert.rejects(
        store.put(
          job,
          part,
          createReadStream(original, { start, end: end - 1 }),
        ),
      );
    }
    const etag = await store.put(
      job,
      part,
      createReadStream(original, { start, end }),
    );
    if (part === 3) {
      assert.equal(
        await store.put(job, part, createReadStream(original, { start, end })),
        etag,
      );
    }
    parts.push({ part, etag });
  }
  const receipt = await store.transfer(job, parts);
  assert.equal(receipt.hash, before);
  const drive = await store.original({ ...job, ...receipt });
  await store.dropStage(job);
  const movie = await transcode(
    drive,
    join(dir, "one-gib.mp4"),
    "playback",
    3_387_144,
  );
  assert.equal(movie.duration, 10);
  assert.equal(await hash(drive), before);
  console.log(
    JSON.stringify({
      test: "1 GiB MOV with free box",
      size,
      parts: parts.length,
      sha256Match: true,
      retried: true,
      bytes: movie.bytes,
    }),
  );
}

try {
  for (const seconds of [10, 30, 60]) {
    const original = join(dir, seconds + ".mov");
    await promisify(execFile)(
      process.env.FFMPEG_PATH || "ffmpeg",
      [
        "-nostdin",
        "-v",
        "error",
        "-filter_threads",
        "2",
        "-f",
        "lavfi",
        "-i",
        "testsrc2=size=3840x2160:rate=30:duration=" + seconds,
        "-f",
        "lavfi",
        "-i",
        "sine=frequency=440:sample_rate=48000:duration=" + seconds,
        "-c:v",
        "libx264",
        "-threads",
        "2",
        "-preset",
        "ultrafast",
        "-crf",
        "23",
        "-ac",
        "2",
        "-c:a",
        "aac",
        "-b:a",
        "192k",
        original,
      ],
      { timeout: 300000, windowsHide: true },
    );
    const originalBytes = (await stat(original)).size;
    if (seconds === 60 && originalBytes <= 50 * 1024 ** 2)
      throw new Error("fixture too small");
    const before = await hash(original);
    const poster = await transcode(
      original,
      join(dir, seconds + ".jpg"),
      "poster",
      524288,
    );
    const start = performance.now();
    const output = await transcode(
      original,
      join(dir, seconds + ".mp4"),
      "playback",
      312500 * seconds + 262144,
    );
    const elapsedMs = Math.round(performance.now() - start);
    if (before !== (await hash(original))) throw new Error("changed source");
    console.log(
      JSON.stringify({
        originalBytes,
        posterBytes: poster.bytes,
        ...output,
        elapsedMs,
        bytesPerMinute: Math.round(output.bytes * 60 / seconds),
        sha256Match: true,
      }),
    );
    if (seconds === 10 && process.argv.includes("--one-gib"))
      await boundary(original);
  }
} finally {
  await rm(dir, { recursive: true, force: true });
}
