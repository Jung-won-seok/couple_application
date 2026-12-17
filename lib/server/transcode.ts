// Worker only. Paths are allocated by the worker, never passed from a request.
import { execFile } from "node:child_process";
import { constants, copyFile, lstat, mkdtemp, rm } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { promisify } from "node:util";

const invoke = promisify(execFile);
const inputOptions = [
  "-v",
  "error",
  "-max_alloc",
  "536870912",
  "-threads",
  "2",
  "-protocol_whitelist",
  "file",
  "-format_whitelist",
  "mov,mp4,m4a,3gp,3g2,mj2,matroska,webm,gif,gif_pipe,png_pipe,apng,webp_pipe,jpeg_pipe,image2",
];

function localPath(file: string) {
  const plain =
    process.platform === "win32" ? file.replace(/^[a-zA-Z]:[\\/]/, "") : file;
  if (!file || /[:%\0\r\n]/.test(plain) || /^[\\/]{2}/.test(file)) {
    throw new Error("invalid_worker_path");
  }
  return resolve(file);
}

async function run(
  tool: "ffmpeg" | "ffprobe",
  args: string[],
  timeout: number,
) {
  const executable =
    tool === "ffmpeg" ? process.env.FFMPEG_PATH : process.env.FFPROBE_PATH;
  try {
    const { stdout } = await invoke(executable || tool, args, {
      windowsHide: true,
      shell: false,
      maxBuffer: 1024 * 1024,
      timeout,
      killSignal: "SIGKILL",
    });
    return stdout;
  } catch (error) {
    // ChildProcess errors include the command, input path and untrusted metadata.
    const failure = error as { code?: string; killed?: boolean };
    if (failure.code === "ENOENT") throw new Error(tool + "_missing");
    throw new Error(tool + (failure.killed ? "_interrupted" : "_failed"));
  }
}

type Stream = {
  codec_type: string;
  codec_name: string;
  width?: number;
  height?: number;
  duration?: string;
  color_transfer?: string;
  disposition?: { attached_pic?: number };
  side_data_list?: { rotation?: number }[];
};

export async function probeSource(inputPath: string) {
  const input = localPath(inputPath);
  if (!(await lstat(input)).isFile()) throw new Error("invalid_worker_source");
  const json = await run(
    "ffprobe",
    [
      ...inputOptions,
      "-show_entries",
      "format=format_name,duration:stream=codec_type,codec_name,width,height,duration,color_transfer:stream_disposition=attached_pic:stream_side_data=rotation",
      "-of",
      "json",
      "-i",
      input,
    ],
    30_000,
  );
  const data: {
    streams: Stream[];
    format?: { duration?: string; format_name?: string };
  } = JSON.parse(json);
  const video = data.streams.find(
    (s) => s.codec_type === "video" && !s.disposition?.attached_pic,
  );
  const sound = data.streams.find((s) => s.codec_type === "audio");
  if (
    !video?.width ||
    !video.height ||
    video.width * video.height > 100_000_000
  ) {
    throw new Error("invalid_worker_video");
  }
  const rotated = video.side_data_list?.some(
    (s) => Math.abs(s.rotation ?? 0) % 180 === 90,
  );
  const duration =
    data.format?.format_name === "image2"
      ? 0
      : Number(video.duration ?? data.format?.duration ?? 0);
  if (!Number.isFinite(duration) || duration < 0)
    throw new Error("invalid_worker_duration");
  return {
    width: rotated ? video.height : video.width,
    height: rotated ? video.width : video.height,
    duration,
    audio: !!sound,
    audioCodec: sound?.codec_name,
    videoCodec: video.codec_name,
    hdr: ["smpte2084", "arib-std-b67"].includes(video.color_transfer ?? ""),
  };
}

function filters(poster: boolean, hdr: boolean) {
  // Dimensions are evaluated after FFmpeg has applied the display matrix.
  const ratio = poster
    ? "min(1,600/max(iw,ih))"
    : "min(1,min(720/min(iw,ih),1920/max(iw,ih)))";
  const scale =
    "scale=w='trunc(iw*" +
    ratio +
    "/2)*2':h='trunc(ih*" +
    ratio +
    "/2)*2':flags=lanczos";
  return [
    scale,
    ...(hdr
      ? [
          "zscale=transfer=linear:npl=100",
          "format=gbrpf32le",
          "zscale=primaries=bt709",
          "tonemap=tonemap=mobius:param=0.3:desat=2",
          "zscale=transfer=bt709:matrix=bt709:range=limited",
        ]
      : []),
    poster ? "format=yuvj420p" : "format=yuv420p",
  ].join(",");
}

// One private scratch file. Only a complete, re-probed file within the reservation
// becomes visible to the uploader. Never overwrite a source or another job's output.
export async function transcode(
  inputPath: string,
  outputPath: string,
  kind: "poster" | "playback",
  maxBytes: number,
) {
  const input = localPath(inputPath);
  const output = localPath(outputPath);
  if (
    input === output ||
    !["poster", "playback"].includes(kind) ||
    !Number.isSafeInteger(maxBytes) ||
    maxBytes <= 0
  ) {
    throw new Error("invalid_worker_job");
  }
  const source = await probeSource(input);
  const poster = kind === "poster";
  if (!poster && source.duration <= 0)
    throw new Error("invalid_worker_duration");
  const scratch = await mkdtemp(join(dirname(output), ".encode-"));
  const file = join(scratch, poster ? "frame.jpg" : "video.mp4");
  try {
    const args = [
      "-nostdin",
      "-n",
      "-xerror",
      "-filter_threads",
      "2",
      ...inputOptions,
      "-i",
      input,
      "-map_metadata",
      "-1",
      "-map_chapters",
      "-1",
      "-sn",
      "-dn",
      "-vf",
      filters(poster, source.hdr),
      "-threads",
      "2",
      "-fs",
      String(maxBytes),
    ];
    // Automatic selection for photos preserves HEIF tile groups in FFmpeg 8.1+.
    if (poster) {
      args.push(
        "-an",
        "-frames:v",
        "1",
        "-c:v",
        "mjpeg",
        "-q:v",
        "5",
        "-f",
        "image2",
        "-update",
        "1",
      );
    } else {
      args.push(
        "-map",
        "0:V:0",
        "-map",
        "0:a:0?",
        "-fpsmax",
        "30",
        "-c:v",
        "libx264",
        "-preset",
        "veryfast",
        "-pix_fmt",
        "yuv420p",
        "-b:v",
        source.audio ? "1872k" : "2000k",
        "-maxrate",
        "2200k",
        "-bufsize",
        "4000k",
        "-g",
        "60",
        "-movflags",
        "+faststart",
      );
      if (source.audio) {
        args.push(
          "-af",
          "aresample=async=1000:first_pts=0",
          "-c:a",
          "aac",
          "-b:a",
          "128k",
          "-ar",
          "48000",
          "-ac",
          "2",
        );
      }
      if (source.hdr)
        args.push(
          "-color_primaries",
          "bt709",
          "-color_trc",
          "bt709",
          "-colorspace",
          "bt709",
        );
      args.push("-f", "mp4");
    }
    await run("ffmpeg", [...args, file], poster ? 90_000 : 30 * 60_000);
    const bytes = (await lstat(file)).size;
    if (bytes <= 0 || bytes > maxBytes) throw new Error("worker_output_limit");
    const out = await probeSource(file);
    const valid = poster
      ? out.videoCodec === "mjpeg" && Math.max(out.width, out.height) <= 600
      : out.videoCodec === "h264" &&
        out.audio === source.audio &&
        (!out.audio || out.audioCodec === "aac") &&
        Math.abs(out.duration - source.duration) <= 0.25 &&
        out.duration > 0 &&
        Math.min(out.width, out.height) <= 720 &&
        out.width <= source.width &&
        out.height <= source.height;
    if (!valid) throw new Error("worker_output_incomplete");
    await copyFile(file, output, constants.COPYFILE_EXCL);
    return {
      bytes,
      width: out.width,
      height: out.height,
      duration: out.duration,
      audio: out.audio,
      hdrMapped: source.hdr,
    };
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
}
