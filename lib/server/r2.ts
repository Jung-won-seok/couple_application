// Node-only S3 subset for private R2 objects. No credentials or signed upload
// URLs are persisted. Internal requests sign headers so logs of query strings
// do not contain credentials.
import { createHash, createHmac } from "node:crypto";
import { budget } from "./budget.ts";

export class MediaError extends Error {
  status: number;
  reason?: string;
  constructor(status: number, reason?: string) {
    super("Media request failed");
    this.status = status;
    this.reason = reason;
  }
}

export function requireMedia(ok: unknown, status = 400): asserts ok {
  if (!ok) throw new MediaError(status);
}

type Fields = Record<string, string>;
const encode = (s: string) =>
  encodeURIComponent(s).replace(
    /[!'()*]/g,
    (c) => "%" + c.charCodeAt(0).toString(16).toUpperCase(),
  );
const hash = (s: string) => createHash("sha256").update(s).digest("hex");
const hmac = (key: string | Buffer, s: string) =>
  createHmac("sha256", key).update(s).digest();
type UploadBudget = { id: string; bytes: number };

export function r2Store(job?: UploadBudget) {
  const account = process.env.R2_ACCOUNT_ID;
  const bucket = process.env.R2_BUCKET;
  const access = process.env.R2_ACCESS_KEY_ID;
  const secret = process.env.R2_SECRET_ACCESS_KEY;
  requireMedia(
    account &&
      /^[a-f0-9]{32}$/.test(account) &&
      bucket &&
      /^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/.test(bucket) &&
      access &&
      /^[a-zA-Z0-9]+$/.test(access) &&
      secret,
    503,
  );
  const host = account + ".r2.cloudflarestorage.com";
  const signatureKey = "AWS4" + secret;

  // AWS Signature V4. The canonical path and query are sent byte-for-byte.
  function sign(
    method: string,
    key: string,
    query: Fields,
    headers: Fields,
    payload: string,
  ) {
    const now = new Date().toISOString().replace(/[-:]|\.\d{3}/g, "");
    const day = now.slice(0, 8);
    const scope = day + "/auto/s3/aws4_request";
    const credential = access + "/" + scope;
    const path = "/" + bucket + "/" + key.split("/").map(encode).join("/");
    const fields: Fields = { host, ...headers };
    fields["x-amz-content-sha256"] = payload;
    fields["x-amz-date"] = now;
    const names = Object.keys(fields).sort();
    const signed = names.join(";");
    const canonical = names
      .map((n) => n + ":" + fields[n].trim().replace(/\s+/g, " ") + "\n")
      .join("");
    const params: Fields = { ...query };
    const search = Object.keys(params)
      .sort()
      .map((k) => encode(k) + "=" + encode(params[k]))
      .join("&");
    const digest = hash(
      [method, path, search, canonical, signed, payload].join("\n"),
    );
    const kDate = hmac(signatureKey, day);
    const kSigning = hmac(hmac(hmac(kDate, "auto"), "s3"), "aws4_request");
    const signature = hmac(
      kSigning,
      ["AWS4-HMAC-SHA256", now, scope, digest].join("\n"),
    ).toString("hex");
    const url = "https://" + host + path + (search ? "?" + search : "");
    fields.authorization =
      "AWS4-HMAC-SHA256 Credential=" +
      credential +
      ", SignedHeaders=" +
      signed +
      ", Signature=" +
      signature;
    return { url, fields };
  }

  // Charge at the only network boundary. ListParts is Class A even though
  // it uses GET. Aborting multipart and DELETE are free, verifying absence
  // via HEAD is not. Replays and network failures are charged individually.
  async function request(
    method: string,
    key: string,
    query: Fields = {},
    headers: Fields = {},
    body?: string | ReadableStream<Uint8Array>,
    stream?: AbortSignal,
  ) {
    if (
      method === "PUT" ||
      method === "POST" ||
      (method === "GET" && query.uploadId)
    ) {
      requireMedia(job, 409);
      await budget("assert", { ...job, a: 1 });
    } else if (method === "HEAD" || method === "GET") {
      await budget("consume", { ...(job ? { id: job.id } : {}), b: 1 });
    } else requireMedia(method === "DELETE", 400);
    // Set Standard explicitly even if a bucket default is misconfigured.
    if (
      (method === "PUT" && !query.uploadId) ||
      (method === "POST" && "uploads" in query)
    )
      headers["x-amz-storage-class"] = "STANDARD";
    const streaming = !!body && typeof body !== "string";
    const { url, fields } = sign(
      method,
      key,
      query,
      headers,
      streaming ? "UNSIGNED-PAYLOAD" : hash(body ?? ""),
    );
    const res = await fetch(url, {
      method,
      headers: fields,
      body,
      ...(streaming && { duplex: "half" }),
      cache: "no-store",
      redirect: "error",
      signal: stream ?? AbortSignal.timeout(25_000),
    } as RequestInit);
    const storageClass = res.headers.get("x-amz-storage-class");
    if (storageClass && storageClass !== "STANDARD") {
      await res.body?.cancel();
      await budget("failed");
      throw new MediaError(507, "unknown");
    }
    if (!res.ok && ![404, 412, ...(stream ? [416] : [])].includes(res.status)) {
      await res.body?.cancel();
      throw new MediaError(res.status === 429 ? 429 : 502);
    }
    return res;
  }

  function streamRead(
    key: string,
    head: boolean,
    range: string | null,
    signal: AbortSignal,
  ) {
    requireMedia(
      !range || (/^bytes=(?:\d+-\d*|-\d+)$/.test(range) && range.length <= 64),
      416,
    );
    return request(
      head ? "HEAD" : "GET",
      key,
      {},
      range ? { range } : {},
      undefined,
      signal,
    );
  }

  function streamPut(
    key: string,
    mime: string,
    size: number,
    data: ReadableStream<Uint8Array>,
    signal: AbortSignal,
    multipart?: { uploadId: string; partNumber: string },
  ) {
    requireMedia(key.startsWith("pending/") && job, 409);
    return request(
      "PUT",
      key,
      multipart ?? {},
      {
        "content-type": mime,
        "content-length": String(size),
        ...(!multipart && { "if-none-match": "*" }),
      },
      data,
      AbortSignal.any([signal, AbortSignal.timeout(600_000)]),
    );
  }

  async function exists(key: string) {
    const { status } = await request("HEAD", key);
    // A cleanup ACK needs an explicit missing-object response.
    requireMedia(status === 200 || status === 404, 502);
    return status === 200;
  }
  async function remove(key: string, uploadId?: string) {
    const res = await request("DELETE", key, uploadId ? { uploadId } : {});
    requireMedia(res.ok || res.status === 404, 502);
  }
  async function create(key: string, mime: string) {
    const res = await request(
      "POST",
      key,
      { uploads: "" },
      { "content-type": mime },
    );
    const id = xmlValue(await res.text(), "UploadId");
    requireMedia(res.ok && id && id.length <= 2048, 502);
    return id;
  }
  async function list(key: string, uploadId: string) {
    const res = await request("GET", key, { uploadId });
    if (res.status === 404) return null;
    const xml = await res.text();
    requireMedia(res.ok && xmlValue(xml, "IsTruncated") !== "true", 502);
    return Array.from(
      xml.matchAll(/<Part>([\s\S]*?)<\/Part>/g),
      ([, entry]) => ({
        part: Number(xmlValue(entry, "PartNumber")),
        etag: xmlValue(entry, "ETag"),
        size: Number(xmlValue(entry, "Size")),
      }),
    );
  }
  async function complete(key: string, uploadId: string, parts: string[]) {
    const xml =
      "<CompleteMultipartUpload>" +
      parts
        .map(
          (etag, index) =>
            "<Part><PartNumber>" +
            (index + 1) +
            "</PartNumber><ETag>" +
            etag +
            "</ETag></Part>",
        )
        .join("") +
      "</CompleteMultipartUpload>";
    const res = await request(
      "POST",
      key,
      { uploadId },
      { "content-type": "application/xml", "if-none-match": "*" },
      xml,
    );
    // A prior request can have succeeded even if its response never arrived.
    if (res.status === 404 || res.status === 412) {
      requireMedia(await exists(key), 409);
      return;
    }
    requireMedia(
      /<CompleteMultipartUploadResult[ >]/.test(await res.text()),
      502,
    );
  }
  async function inspect(key: string, size: number, mime: string) {
    const head = await request("HEAD", key);
    const etag = head.headers.get("etag");
    requireMedia(
      head.ok && etag && Number(head.headers.get("content-length")) === size,
      409,
    );
    requireMedia(
      head.headers.get("content-type") === mime &&
        !head.headers.has("content-encoding"),
      415,
    );
    const res = await request(
      "GET",
      key,
      {},
      { range: "bytes=0-255", "if-match": etag },
    );
    if (res.status !== 206) {
      await res.body?.cancel();
      throw new MediaError(409);
    }
    const bytes = Buffer.from(await res.arrayBuffer());
    requireMedia(
      bytes.length === Math.min(256, size) && matchesMedia(bytes, mime),
      415,
    );
    return etag;
  }
  // The relay only stages bytes. This server-side copy follows validation.
  async function publish(key: string, size: number, mime: string) {
    const source = "pending/" + key;
    if (!(await exists(key))) {
      const etag = await inspect(source, size, mime);
      const res = await request(
        "PUT",
        key,
        {},
        {
          "x-amz-copy-source": "/" + bucket + "/" + source,
          "x-amz-copy-source-if-match": etag,
          "cf-copy-destination-if-none-match": "*",
          "x-amz-metadata-directive": "REPLACE",
          "cache-control": "private, no-store",
          "content-type": mime,
        },
      );
      if (res.status !== 412)
        requireMedia(
          res.ok && /<CopyObjectResult[ >]/.test(await res.text()),
          502,
        );
    }
    // This check covers a race, a lost copy response and a retry after a DB error.
    await inspect(key, size, mime);
  }
  return {
    streamRead,
    streamPut,
    exists,
    create,
    list,
    complete,
    publish,
    remove,
  };
}

// Parse only scalar fields in the S3 responses above. No XML entity expansion.
function xmlValue(text: string, tag: string) {
  const value =
    text.match(new RegExp("<" + tag + ">([^<]+)</" + tag + ">"))?.[1] ?? "";
  return value
    .replaceAll("&quot;", '"')
    .replaceAll("&#34;", '"')
    .replaceAll("&apos;", "'")
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&amp;", "&");
}

export function matchesMedia(buffer: Buffer, mime: string) {
  const text = buffer.toString("latin1");
  switch (mime) {
    case "image/jpeg":
      return text.startsWith("\xff\xd8\xff");
    case "image/png":
      return text.startsWith("\x89PNG\r\n\x1a\n");
    case "image/webp":
      return text.startsWith("RIFF") && text.slice(8, 12) === "WEBP";
    case "image/gif":
      return /^GIF8[79]a/.test(text);
    case "video/webm":
      return text.startsWith("\x1a\x45\xdf\xa3") && text.includes("webm");
  }
  if (text.slice(4, 8) !== "ftyp") {
    // Older QuickTime recordings start directly with a movie or a media atom.
    return (
      mime === "video/quicktime" && /^(moov|wide|mdat)$/.test(text.slice(4, 8))
    );
  }
  const brand = text.slice(8, 12);
  switch (mime) {
    case "image/avif":
      return /^(avif|avis)$/.test(brand);
    case "image/heif":
    case "image/heic":
      return /^(heic|heix|hevc|hevx|mif1|msf1|heim|heis)$/.test(brand);
    case "video/quicktime":
      return brand === "qt  ";
    case "video/mp4":
    case "video/x-m4v":
      return /^(iso[m0-9]|mp4[12]|avc1|M4V |M4VH|M4VP|dash|MSNV|F4V )$/.test(
        brand,
      );
    default:
      return false;
  }
}
