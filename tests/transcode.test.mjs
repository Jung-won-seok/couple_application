import assert from "node:assert/strict";
import { execFile, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { promisify } from "node:util";
import { probeSource, transcode } from "../lib/server/transcode.ts";

const ffmpeg = process.env.FFMPEG_PATH || "ffmpeg";
const ffprobe = process.env.FFPROBE_PATH || "ffprobe";
const available = [ffmpeg, ffprobe].every(
  (bin) =>
    spawnSync(bin, ["-version"], {
      windowsHide: true,
      timeout: 10_000,
      stdio: "ignore",
    }).status === 0,
);

const mediaTest = (name, fn) =>
  test(
    name,
    {
      skip:
        !available &&
        process.env.REQUIRE_FFMPEG !== "1" &&
        "FFmpeg + ffprobe required",
    },
    async (t) => {
      assert.ok(available, "Set FFMPEG_PATH + FFPROBE_PATH");
      const dir = await mkdtemp(join(tmpdir(), "saitnal-codec-"));
      t.after(() => rm(dir, { recursive: true, force: true }));
      await fn((file) => join(dir, file));
    },
  );
const run = async (bin, args) =>
  (
    await promisify(execFile)(bin, ["-v", "error", ...args], {
      timeout: 30_000,
      windowsHide: true,
    })
  ).stdout;
const fixture = (...args) =>
  run(ffmpeg, ["-nostdin", "-filter_threads", "2", ...args]);
const source = (size, duration = 1) => [
  "-f",
  "lavfi",
  "-i",
  "testsrc2=size=" + size + ":rate=30:duration=" + duration,
];
const encode = ["-c:v", "libx264", "-preset", "ultrafast", "-threads", "2"];
const digest = async (file) =>
  createHash("sha256")
    .update(await readFile(file))
    .digest("hex");

test("encoder refuses protocols, image sequences, overwrite and non-positive reservations", async () => {
  for (const path of [
    "https://example.invalid/live",
    "//host/share",
    "file:///input",
    "concat:apple|pear",
    "frames%04d.jpg",
  ]) {
    await assert.rejects(probeSource(path), /invalid_worker_path/);
  }
  await assert.rejects(
    transcode("input", "input", "poster", 1024),
    /invalid_worker_job/,
  );
  await assert.rejects(
    transcode("input", "output", "playback", 0),
    /invalid_worker_job/,
  );
});

mediaTest(
  "rotated MOV becomes fast-start 720×1280 H.264/AAC with synchronized sound, JPEG poster and identical source hash",
  async (file) => {
    const raw = file("raw.mp4"),
      input = file("original.mov"),
      out = file("play.mp4");
    await fixture(
      ...source("1920x1080", 2),
      "-f",
      "lavfi",
      "-i",
      "sine=frequency=440:sample_rate=48000:duration=2",
      ...encode,
      "-c:a",
      "aac",
      raw,
    );
    await fixture(
      "-display_rotation:v:0",
      "90",
      "-i",
      raw,
      "-c",
      "copy",
      input,
    );
    const before = await digest(input);
    const movie = await transcode(input, out, "playback", 1_200_000);
    assert.equal(movie.width, 720);
    assert.equal(movie.height, 1280);
    assert.ok(movie.audio);
    assert.ok(Math.abs(movie.duration - 2) < 0.1);
    const info = await probeSource(out);
    assert.equal(info.videoCodec, "h264");
    assert.equal(info.audioCodec, "aac");
    const { streams } = JSON.parse(
      await run(ffprobe, [
        "-show_entries",
        "stream=duration,start_time",
        "-of",
        "json",
        out,
      ]),
    );
    assert.equal(streams.length, 2);
    for (const field of ["duration", "start_time"]) {
      assert.ok(
        Math.abs(Number(streams[0][field]) - Number(streams[1][field])) < 0.1,
      );
    }
    const bytes = await readFile(out);
    assert.equal(bytes.length, movie.bytes);
    assert.ok(
      bytes.indexOf("moov") > 0 &&
        bytes.indexOf("moov") < bytes.indexOf("mdat"),
    );
    const poster = await transcode(
      input,
      file("poster.jpg"),
      "poster",
      512 * 1024,
    );
    assert.equal(poster.height, 600);
    assert.ok(poster.width < poster.height);
    assert.equal(before, await digest(input));
  },
);

mediaTest(
  "small silent MP4 stays silent and unscaled, over-budget output never replaces an existing file",
  async (file) => {
    const input = file("silent.mp4");
    await fixture(...source("320x180"), ...encode, input);
    const before = await digest(input);
    const movie = await transcode(
      input,
      file("small.mp4"),
      "playback",
      512 * 1024,
    );
    assert.deepEqual(
      [movie.width, movie.height, movie.audio],
      [320, 180, false],
    );
    await assert.rejects(transcode(input, file("bad.mp4"), "playback", 1024));
    await assert.rejects(
      transcode(input, file("small.mp4"), "poster", 512 * 1024),
      { code: "EEXIST" },
    );
    assert.deepEqual((await readdir(file("."))).sort(), [
      "silent.mp4",
      "small.mp4",
    ]);
    assert.equal(before, await digest(input));
  },
);

mediaTest(
  "synthetic 10-bit HLG and PQ inputs are tone-mapped to BT.709",
  async (file) => {
    for (const transfer of ["arib-std-b67", "smpte2084"]) {
      const raw = file(transfer + ".mov");
      await fixture(
        ...source("640x360"),
        "-vf",
        "setparams=range=limited:color_primaries=bt709:color_trc=bt709:colorspace=bt709," +
          "zscale=transfer=linear:npl=100,format=gbrpf32le,zscale=primaries=bt2020:transfer=" +
          transfer +
          ":matrix=bt2020nc:range=limited:npl=100,format=yuv420p10le",
        "-c:v",
        "libx265",
        "-preset",
        "ultrafast",
        "-tag:v",
        "hvc1",
        "-x265-params",
        "pools=1:log-level=error:colorprim=bt2020:transfer=" +
          transfer +
          ":colormatrix=bt2020nc",
        "-pix_fmt",
        "yuv420p10le",
        "-color_primaries",
        "bt2020",
        "-colorspace",
        "bt2020nc",
        "-color_trc",
        transfer,
        raw,
      );
      const out = file(transfer + ".mp4");
      assert.equal(
        (await transcode(raw, out, "playback", 512 * 1024)).hdrMapped,
        true,
      );
      assert.equal(
        (await transcode(raw, file(transfer + ".jpg"), "poster", 512 * 1024))
          .hdrMapped,
        true,
      );
      const levels = await fixture(
        "-i",
        out,
        "-frames:v",
        "1",
        "-vf",
        "signalstats,metadata=mode=print:file=-",
        "-f",
        "null",
        "-",
      );
      const low = Number(levels.match(/YLOW=(\d+)/)?.[1]);
      const high = Number(levels.match(/YHIGH=(\d+)/)?.[1]);
      const saturation = Number(levels.match(/SATAVG=([\d.]+)/)?.[1]);
      assert.ok(low > 15 && low < 80 && high > 150 && high < 236);
      assert.ok(saturation > 55 && saturation < 115);
      const { streams } = JSON.parse(
        await run(ffprobe, [
          "-show_entries",
          "stream=color_space,color_transfer,color_primaries,pix_fmt",
          "-of",
          "json",
          out,
        ]),
      );
      assert.deepEqual(streams[0], {
        color_space: "bt709",
        color_transfer: "bt709",
        color_primaries: "bt709",
        pix_fmt: "yuv420p",
      });
    }
  },
);

mediaTest(
  "HEIC and JPEG photos produce JPEG previews without changing source bytes",
  async (file) => {
    // A synthetic uniform 36x64 RGB(127,194,225) image generated using Pillow + pillow-heif.
    const input = file("blue.heic");
    await writeFile(
      input,
      Buffer.from(
        "AAAAHGZ0eXBoZWljAAAAAG1pZjFoZWljbWlhZgAAAX1tZXRhAAAAAAAAACFoZGxyAAAAAAAAAABwaWN0AAAAAAAAAAAAAAAAAAAAACJpbG9jAAAAAERAAAEAAQAAAAABoQABAAAAAAAAAB0AAAAjaWluZgAAAAAAAQAAABVpbmZlAgAAAAABAABodmMxAAAAAA5waXRtAAAAAAABAAAA/WlwcnAAAADdaXBjbwAAAHZodmNDAQNwAAAAkAAAAAAAHvAA/P34+AAADwNgAAEAGEABDAH//wNwAAADAJAAAAMAAAMAHroCQGEAAQAqQgEBA3AAAAMAkAAAAwAAAwAeoCCBBZbq5Ka5uAhoMCAAAAMDIAAAAwAhYgABAAZEAcFzwIkAAAATY29scm5jbHgAAQANAAaAAAAAFGlzcGUAAAAAAAAAQAAAAEAAAAAoY2xhcAAAACQAAAABAAAAQAAAAAH////kAAAAAgAAAAAAAAACAAAAEHBpeGkAAAAAAwgICAAAABhpcG1hAAAAAAAAAAEAAQWBAgMFhAAAACVtZGF0AAAAGSgBrxOA+BDhp3/8Nqiv9ufV/2MCvzopDPg=",
        "base64",
      ),
    );
    assert.equal((await probeSource(input)).videoCodec, "hevc");
    const jpg = file("blue.jpg");
    for (const [original, preview] of [
      [input, jpg],
      [jpg, file("smaller.jpg")],
    ]) {
      const before = await digest(original);
      const poster = await transcode(original, preview, "poster", 512 * 1024);
      assert.equal((await probeSource(preview)).videoCodec, "mjpeg");
      assert.deepEqual([poster.width, poster.height], [36, 64]);
      assert.equal(before, await digest(original));
    }
  },
);

mediaTest("playlist data cannot select another source", async (file) => {
  const input = file("fake.mp4");
  await writeFile(
    input,
    "#EXTM3U\n#EXT-X-TARGETDURATION:1\n#EXTINF:1,\nother.mp4\n#EXT-X-ENDLIST\n",
  );
  await assert.rejects(probeSource(input), /ffprobe_failed/);
});
