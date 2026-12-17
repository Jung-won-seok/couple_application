import { createClient } from "@supabase/supabase-js";

export type BudgetCategory = "temporary" | "playback" | "poster" | "other";
export type BudgetAction =
  | "reserve"
  | "assert"
  | "consume"
  | "check"
  | "commit"
  | "release"
  | "remove"
  | "status"
  | "admin"
  | "sync"
  | "failed";
export type BudgetInput = {
  id?: string;
  bytes?: number;
  a?: number;
  b?: number;
  category?: BudgetCategory;
  owner?: string;
  checkB?: number;
  periodStart?: string;
  periodEnd?: string;
  at?: string;
  verified?: boolean;
  peaks?: number[];
  baseline?: number;
  correction?: boolean;
  observedReservationBytes?: number;
  account?: string;
};

export type BudgetSnapshot = {
  bytes: number;
  reserved: number;
  monthly: number;
  forecast: number;
  a: number;
  b: number;
  reservedA: number;
  reservedB: number;
  clearedBytes: number;
  categories: Record<BudgetCategory, number>;
  periodStart: string | null;
  periodEnd: string | null;
  lastSync: string | null;
  blocked: string[];
  stale: boolean;
  staleReason?: "period" | "unverified" | "expired" | null;
  purge: boolean;
  alerts: {
    id: string;
    metric: string;
    stage: string;
    at: string;
    value: number;
  }[];
};

export type BudgetResult = {
  ok: boolean;
  snapshot: BudgetSnapshot;
  reason?: string;
  projected?: number;
};
export type BudgetRpc = (
  action: BudgetAction,
  input: BudgetInput,
) => Promise<BudgetResult>;

export class BudgetError extends Error {
  status: number;
  reason: string;
  projected: number;
  snapshot?: BudgetSnapshot;
  get blocked(){return this.snapshot?.blocked.includes(this.reason)||undefined}
  constructor(reason = "unknown", projected = 0, snapshot?: BudgetSnapshot) {
    super("Storage budget request refused");
    this.name = "BudgetError";
    this.reason = reason;
    this.status =
      reason === "unknown"
        ? 503
        : reason === "admin"
          ? 403
          : reason === "reservation"
            ? 409
            : 429;
    this.projected = projected;
    this.snapshot = snapshot;
  }
}

export function budgetAccount() {
  return process.env.R2_ACCOUNT_ID || "local";
}

const invoke: BudgetRpc = async (operation, input) => {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new BudgetError();
  const server = createClient(url, key, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
  });
  const { data, error } = await server.rpc("r2_budget", { operation, input });
  if (error || !data) throw new BudgetError();
  return data;
};

// Never forward the client's raw body to this service-only API.
export async function budget(
  action: BudgetAction,
  input: BudgetInput = {},
  rpc: BudgetRpc = invoke,
): Promise<BudgetSnapshot> {
  let response;
  try {
    response = await rpc(action, { ...input, account: budgetAccount() });
  } catch {
    throw new BudgetError();
  }
  if (response?.ok !== true || !response.snapshot)
    throw new BudgetError(
      response?.reason,
      response?.projected,
      response?.snapshot,
    );
  return response.snapshot;
}

// Synthetic account data for isolated local repositories. No provider requests.
export function mockBudgetSnapshot(now = new Date()): BudgetInput {
  const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  const end = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1),
  );
  return {
    periodStart: start.toISOString(),
    periodEnd: end.toISOString(),
    at: now.toISOString(),
    bytes: 0,
    a: 0,
    b: 0,
    verified: true,
    peaks: Array(now.getUTCDate()).fill(0),
  };
}

const classA = new Set([
  "listbuckets",
  "putbucket",
  "listobjects",
  "listobjectsv2",
  "putobject",
  "copyobject",
  "completemultipartupload",
  "createmultipartupload",
  "lifecyclestoragetiertransition",
  "listmultipartuploads",
  "uploadpart",
  "uploadpartcopy",
  "listparts",
  "putbucketencryption",
  "putbucketcors",
  "putbucketlifecycleconfiguration",
]);
const classB = new Set([
  "headbucket",
  "headobject",
  "getobject",
  "usagesummary",
  "getbucketencryption",
  "getbucketcors",
  "getbucketlifecycleconfiguration",
]);
const free = new Set(["deleteobject", "deletebucket", "abortmultipartupload"]);
const dayMs = 86400000;
const integer = (n: unknown) => {
  if (typeof n !== "number" || !Number.isSafeInteger(n) || n < 0)
    throw new BudgetError();
  return n;
};

type Analytics = {
  dimensions: { bucketName?: string; actionType?: string; datetime?: string };
  max?: { payloadSize: number; metadataSize: number };
  sum?: { requests: number };
};
type AnalyticsRequest = {
  account: string;
  token: string;
  buckets: string[];
  start: string;
  end: string;
  baseline: number;
  a: number;
  b: number;
};

// GraphQL is delayed telemetry, never a substitute for the transactional guard.
// Query the whole account, including buckets not used by this deployment.
// Unrecognised operations are conservatively charged to both request counters.
export async function measureR2(
  config: AnalyticsRequest,
  at = new Date(),
  fetcher: typeof fetch = fetch,
): Promise<BudgetInput> {
  const { account, token, buckets, start, end, baseline } = config;
  const begin = Date.parse(start),
    finish = Date.parse(end),
    until = at.getTime();
  const count = Math.floor((until - begin) / dayMs) + 1;
  if (
    !/^[a-f0-9]{32}$/i.test(account) ||
    !token ||
    !buckets.length ||
    buckets.some((x) => !x) ||
    !Number.isFinite(begin + finish + until) ||
    begin > until ||
    until >= finish ||
    begin % dayMs ||
    finish % dayMs ||
    (finish - begin) / dayMs < 28 ||
    (finish - begin) / dayMs > 31
  )
    throw new BudgetError();

  const stamp = (time: number) => JSON.stringify(new Date(time).toISOString());
  const window = (from: number, to: number) =>
    `filter:{datetime_geq:${stamp(from)},datetime_leq:${stamp(to)}}`;
  const call = async (fields: string) => {
    const query = `query SaitnalAccount($accountTag:string!) {
      viewer {accounts(filter:{accountTag:$accountTag}) { ${fields} }}
    }`;
    const response = await fetcher(
      "https://api.cloudflare.com/client/v4/graphql",
      {
        method: "POST",
        cache: "no-store",
        redirect: "error",
        headers: {
          "content-type": "application/json",
          Authorization: "Bearer " + token,
        },
        body: JSON.stringify({ query, variables: { accountTag: account } }),
        signal: AbortSignal.timeout(8000),
      },
    );
    if (!response.ok) throw new BudgetError();
    const result = await response.json();
    const accounts = result?.data?.viewer?.accounts;
    if (
      result?.errors?.length ||
      !Array.isArray(accounts) ||
      accounts.length !== 1
    )
      throw new BudgetError();
    return accounts[0] as Record<string, Analytics[]>;
  };
  const checked = (rows: Analytics[]) => {
    if (!Array.isArray(rows) || rows.length >= 10000) throw new BudgetError();
    return rows;
  };
  const size = (row: Analytics) =>
    integer(row.max?.payloadSize) + integer(row.max?.metadataSize);
  const groups = await call(`
    ops:r2OperationsAdaptiveGroups(limit:10000,${window(begin, until)}) {
      dimensions {actionType} sum {requests}
    }
    recent:r2StorageAdaptiveGroups(limit:10000,${window(until - 600000, until)},orderBy:[datetime_DESC]) {
      dimensions {bucketName datetime} max {payloadSize metadataSize}
    }`);
  let a = 0,
    b = 0;
  for (const row of checked(groups.ops)) {
    const operation = (row.dimensions.actionType || "").toLowerCase();
    if (free.has(operation)) continue;
    const n = integer(row.sum?.requests);
    if (!classB.has(operation)) a += n;
    if (!classA.has(operation)) b += n;
  }
  const latest = new Map<string, number>();
  for (const row of checked(groups.recent)) {
    const name = row.dimensions.bucketName;
    const time = Date.parse(row.dimensions.datetime || "");
    if (
      !name ||
      !buckets.includes(name) ||
      !Number.isFinite(time) ||
      time < until - 600000 ||
      time > until
    )
      throw new BudgetError();
    if (!latest.has(name)) latest.set(name, size(row));
  }
  if (buckets.some((name) => !latest.has(name))) throw new BudgetError();

  // Sum per-bucket daily maxima (an upper bound on simultaneous account peaks).
  // Batch small groups of aliases to avoid truncating minute-level time series.
  const peaks: number[] = [];
  for (let i = 0; i < count; i += 6) {
    const fields = [];
    for (let j = i; j < Math.min(count, i + 6); j++) {
      const from = begin + j * dayMs;
      fields.push(`p${j}:r2StorageAdaptiveGroups(limit:10000,${window(from, Math.min(from + dayMs, until))}) {
        dimensions {bucketName} max {payloadSize metadataSize}
      }`);
    }
    const historical = await call(fields.join("\n"));
    for (let j = i; j < Math.min(count, i + 6); j++) {
      const rows = checked(historical["p" + j]);
      if (
        new Set(rows.map((row) => row.dimensions.bucketName)).size !==
          buckets.length ||
        rows.some((x) => !buckets.includes(x.dimensions.bucketName || ""))
      )
        throw new BudgetError();
      peaks.push(integer(rows.reduce((total, row) => total + size(row), 0)));
    }
  }
  return {
    periodStart: start,
    periodEnd: end,
    at: at.toISOString(),
    verified: true,
    a: Math.max(integer(config.a), integer(a)),
    b: Math.max(integer(config.b), integer(b)),
    baseline: integer(baseline),
    bytes: integer([...latest.values()].reduce((x, y) => x + y, 0)),
    peaks,
  };
}

export async function reconcileBudget(): Promise<BudgetSnapshot> {
  const env = process.env;
  try {
    if (
      env.SAITNAL_DRIVE_MOCK === "1" &&
      !env.R2_ACCOUNT_ID &&
      !env.R2_ACCESS_KEY_ID &&
      !env.R2_SECRET_ACCESS_KEY &&
      !env.R2_ANALYTICS_TOKEN
    ) {
      const { localDriveConfig } = await import("./driveLocal.ts");
      localDriveConfig();
      return await budget("sync", mockBudgetSnapshot());
    }
    if (env.R2_BUDGET_EXCLUSIVE !== "1") throw new BudgetError();
    const configured = (n: string | undefined) =>
      integer(n?.trim() ? Number(n) : NaN);
    const metrics = await measureR2({
      account: budgetAccount(),
      token: env.R2_ANALYTICS_TOKEN || "",
      buckets: (env.R2_BUDGET_BUCKETS || env.R2_BUCKET || "")
        .split(",")
        .map((x) => x.trim()),
      start: env.R2_PERIOD_START || "",
      end: env.R2_PERIOD_END || "",
      baseline: configured(env.R2_BASELINE_BYTES),
      a: configured(env.R2_BASELINE_A),
      b: configured(env.R2_BASELINE_B),
    });
    return await budget("sync", metrics);
  } catch {
    // Persist a fail-closed state. Never include provider error bodies or tokens.
    return budget("failed");
  }
}
