// Server only. Never serialize an AssetState to the browser. Keys, file IDs,
// receipt hashes and worker tokens stay on the trusted side of the gateway.
import { createClient } from "@supabase/supabase-js";

export type AssetStatus =
  | "uploading"
  | "uploaded"
  | "stored"
  | "preparing"
  | "ready"
  | "evicted"
  | "blocked"
  | "reconnect"
  | "failed"
  | "deleted";

export type AssetFile = {
  key: string;
  bytes: number;
  hash: string;
  receipt: string;
};

export type AssetJob =
  | "stage"
  | "poster"
  | "playback"
  | "purge"
  | "trash"
  | "unlink";

export type AssetAction =
  | "summary"
  | "settings"
  | "connect"
  | "disconnect"
  | "consent"
  | "revoke"
  | "begin"
  | "known"
  | "inspect"
  | "uploaded"
  | "verify"
  | "lookup"
  | "lease"
  | "played"
  | "enqueue"
  | "delete"
  | "cancel"
  | "retry"
  | "claim"
  | "complete"
  | "fail";

export type DriveSettings = {
  room: string;
  owner: string;
  connected: boolean;
  consented: boolean;
  stale: number;
};

export type AssetState = DriveSettings & {
  provider: "mock-drive" | "google-drive";
  id: string;
  mime: string;
  size: number;
  path: string;
  thumbnail: string | null;
  driveId: string | null;
  hash: string | null;
  version: number;
  preset: string;
  status: AssetStatus;
  attached: boolean;
  poster: AssetFile | null;
  playback: AssetFile | null;
  plays: number;
  lastPlayed: string | null;
  cover: boolean;
  places: number;
  job?: AssetJob;
  target?: "poster" | "playback";
  token?: string;
};

export class AssetError extends Error {
  status: number;
  constructor(status: number) {
    super("Media operation unavailable");
    this.status = status;
  }
}

type Input = Record<string, unknown>;
export type AssetRpc = (action: AssetAction, input: Input) => Promise<unknown>;

const service: AssetRpc = async (action, input) => {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new AssetError(503);
  const client = createClient(url, key, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
  });
  const { data, error } = await client.rpc("drive_assets", { action, input });
  if (error) throw error;
  return data;
};

export type AssetResult<A extends AssetAction> = A extends "summary"
  ? {
      originals: number;
      posters: number;
      playback: number;
      pending: number;
      legacy: number;
      migrated: number;
    }
  : A extends "claim" | "known"
    ? AssetState | null
    : A extends "settings" | "connect" | "disconnect" | "consent" | "revoke"
      ? DriveSettings
      : AssetState;

export async function assets<A extends AssetAction>(
  action: A,
  input: Input = {},
  rpc: AssetRpc = service,
): Promise<AssetResult<A>> {
  try {
    const state = await rpc(action, input);
    if (!state && action !== "claim" && action !== "known") {
      throw new AssetError(503);
    }
    return state as AssetResult<A>;
  } catch (error) {
    if (error instanceof AssetError) throw error;
    const code = (error as { code?: string } | null)?.code;
    if (code === "42501") throw new AssetError(403);
    if (code === "P0001" || code?.startsWith("22") || code?.startsWith("23"))
      throw new AssetError(409);
    throw new AssetError(503);
  }
}
