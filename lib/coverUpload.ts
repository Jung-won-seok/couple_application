import {
  publishMedia,
  selectUploads,
  type Transport,
  type UploadItem,
} from "./upload.ts";
import { captureDay } from "./uploadDate.ts";
import { makeThumbnail } from "./thumbnail.ts";

// Keep the same job and its verified album row through a save_profile retry.
// A profile change is a separate operation and must never roll back that row.
export function coverUpload(
  file: File,
  coupleId: string,
  uid: string,
  today: string,
  transport: Transport,
  lifecycle: {
    startTransfer: (uid: string, item: UploadItem) => void;
    finishTransfer: (uid: string, item: UploadItem) => void;
    abandonTransfer: (uid: string, item: UploadItem) => Promise<void>;
  },
  provider: "drive" | "r2" = "r2",
) {
  const { accepted, excluded } = selectUploads(
    [file],
    [],
    coupleId,
    uid,
    "album",
    provider,
  );
  const item = accepted[0];
  if (!item) throw new Error(excluded[0].reason);
  if (!item.mime.startsWith("image/"))
    throw new Error("커플 사진을 골라 주세요.");
  const controller = new AbortController();
  const signal = controller.signal;
  const preview = makeThumbnail(
    file.slice(0, file.size, item.mime),
    item.mime,
    signal,
  ).catch(() => undefined);
  const day = captureDay(file, item.mime, today);
  let committed: string | undefined;
  let active: Promise<string> | undefined;
  let staged = false;
  async function run() {
    const details = {
      couple_id: coupleId,
      day: await day,
      favorite: false,
      fourcut: false,
      plan_id: null,
      caption: "",
    };
    const poster = await preview;
    signal.throwIfAborted();
    lifecycle.startTransfer(uid, item);
    staged = true;
    await publishMedia(
      item,
      poster,
      details,
      {
        put: transport.put,
        async register(row) {
          await transport.register(row);
          committed = row.path;
          lifecycle.finishTransfer(uid, item);
        },
      },
      signal,
      () => {},
    );
    return committed!;
  }
  return {
    save() {
      if (committed) return Promise.resolve(committed);
      return (active ??= run().finally(() => {
        active = undefined;
      }));
    },
    async dispose(cancel = true) {
      controller.abort();
      await active?.catch(() => {});
      if (staged && !committed && (provider !== "drive" || cancel)) {
        staged = false;
        await lifecycle.abandonTransfer(uid, item);
      }
    },
  };
}
