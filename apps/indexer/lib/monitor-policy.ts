/**
 * The stock-safety monitor's policy: what each Stock Token's execution status should be, from Robinhood's asset
 * API, and the onchain changes that would get it there. Pure, so it can be tested without a chain or the API.
 *
 * The monitor key can only restrict a listed token in TokenRegistry or clear its own restriction (see
 * contracts/src/TokenRegistry.sol). Anything it doesn't understand restricts: an unknown status, a missing
 * capability, a token the API no longer lists. Restrictions block new copy buys only; sells and owner exits
 * carry on under the vault's other checks.
 */

/** TokenRegistry's AssetStatus. */
export const STATUS = { ACTIVE: 0, CLOSING_ONLY: 1, HALTED: 2 } as const;
export type Status = keyof typeof STATUS;

/** The fields of one `api.robinhood.com/rhj/assets` entry the policy reads. */
export type ApiAsset = {
  tokenSymbol: string;
  deployments: { contractAddress: string; chainId: number }[];
  status: string;
  currentMultiplier?: string;
  pendingMultiplier?: string;
  tradingCapabilities?: Record<string, { whole?: string; fractional?: string } | undefined>;
};

export type Desired = { status: Status; reason: string };

const ACTIVE_ASSET = "ASSET_STATUS_ACTIVE";
const TRADABLE = "TRADING_STATUS_TRADABLE";
const UNTRADABLE = "TRADING_STATUS_UNTRADABLE";
/** Sessions every asset must report: copies run around the clock. Any other session the API sends is checked too. */
const SESSIONS = ["market", "extended", "overnight"] as const;

/** Reasons are stored onchain as bytes32: short ASCII. */
export function reasonCode(s: string): string {
  return s
    .toUpperCase()
    .replace(/[^A-Z0-9_]/g, "_")
    .slice(0, 32);
}

/**
 * One token's status. Whole-share trading capability is what counts, in every session the API reports (including
 * ones added later); fractional capability is about Robinhood's brokerage, not onchain pool trading, so it's
 * reported but not enforced.
 */
export function desiredStatus(asset: ApiAsset | undefined): Desired {
  if (!asset) return { status: "CLOSING_ONLY", reason: "NOT_IN_ASSET_LIST" };
  if (asset.status !== ACTIVE_ASSET) return { status: "HALTED", reason: reasonCode(asset.status || "ASSET_STATUS_UNKNOWN") };

  const caps = asset.tradingCapabilities ?? {};
  const sessions = [...new Set<string>([...SESSIONS, ...Object.keys(caps)])];
  const whole = sessions.map((s) => [s, caps[s]?.whole] as const);
  if (whole.every(([, w]) => w === UNTRADABLE)) return { status: "HALTED", reason: "UNTRADABLE" };
  const blocked = whole.find(([, w]) => w !== TRADABLE);
  if (blocked) {
    const [session, w] = blocked;
    const what = w ? w.replace(/^TRADING_STATUS_/, "") : "UNKNOWN";
    return { status: "CLOSING_ONLY", reason: reasonCode(`${session}_${what}`) };
  }

  const pending = asset.pendingMultiplier?.trim();
  if (pending && pending !== asset.currentMultiplier?.trim()) return { status: "CLOSING_ONLY", reason: "MULTIPLIER_PENDING" };
  return { status: "ACTIVE", reason: ACTIVE_ASSET };
}

const isObject = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);
const optString = (x: unknown) => x === undefined || x === null || typeof x === "string";

/** Is this entry the shape the policy reads? Anything else is MALFORMED. */
export function wellFormed(a: unknown): a is ApiAsset {
  if (!isObject(a)) return false;
  if (typeof a.tokenSymbol !== "string" || typeof a.status !== "string" || !Array.isArray(a.deployments)) return false;
  if (!optString(a.currentMultiplier) || !optString(a.pendingMultiplier)) return false;
  const caps = a.tradingCapabilities;
  if (caps === undefined || caps === null) return true;
  if (!isObject(caps)) return false;
  return Object.values(caps).every((c) => c === undefined || (isObject(c) && optString(c.whole) && optString(c.fractional)));
}

/** The monitor's own restriction on a token, as TokenRegistry.restriction(token, Monitor) returns it. */
export type Onchain = { token: string; status: number; reason: string };

export type Action =
  | { kind: "restrict"; token: string; symbol: string | null; status: Exclude<Status, "ACTIVE">; reason: string }
  | { kind: "clear"; token: string; symbol: string | null; reason: string };

/** One token's verdict from the API. */
export type Entry = { symbol: string | null; desired: Desired };

/**
 * The API response indexed by lowercase Robinhood Chain contract address, each with its verdict. An address
 * listed more than once is CLOSING_ONLY (DUPLICATE_ENTRY), whatever the entries say; an entry that isn't the
 * expected shape is CLOSING_ONLY (MALFORMED) when its address can be read, and counted either way.
 */
export type AssetIndex = { entries: Map<string, Entry>; total: number; malformed: number };

const ADDRESS = /^0x[0-9a-fA-F]{40}$/;

export function indexAssets(assets: unknown[], chainId: number): AssetIndex {
  const entries = new Map<string, Entry>();
  let malformed = 0;
  for (const a of assets) {
    const deployments = isObject(a) && Array.isArray(a.deployments) ? a.deployments : null;
    if (!deployments) {
      malformed++;
      continue;
    }
    const ours = deployments.filter((d) => isObject(d) && d.chainId === chainId);
    const addresses = ours.map((d) => d.contractAddress).filter((x): x is string => typeof x === "string" && ADDRESS.test(x));
    const ok = wellFormed(a) && addresses.length === ours.length;
    if (!ok) malformed++;
    const symbol = isObject(a) && typeof a.tokenSymbol === "string" ? a.tokenSymbol : null;
    let desired: Desired;
    try {
      desired = ok ? desiredStatus(a as ApiAsset) : { status: "CLOSING_ONLY", reason: "MALFORMED" };
    } catch {
      desired = { status: "CLOSING_ONLY", reason: "MALFORMED" };
    }
    for (const addr of addresses) {
      const key = addr.toLowerCase();
      entries.set(key, entries.has(key) ? { symbol, desired: { status: "CLOSING_ONLY", reason: "DUPLICATE_ENTRY" } } : { symbol, desired });
    }
  }
  return { entries, total: assets.length, malformed };
}

/** A response too broken to act on: nothing for this chain, or most entries malformed. The cycle fails. */
export function untrustworthy(index: AssetIndex): string | null {
  if (index.total === 0 || index.entries.size === 0) return "no Stock Tokens for this chain in the response";
  if (index.malformed * 2 > index.total) return `${index.malformed} of ${index.total} entries malformed`;
  return null;
}

/** The transactions that bring the monitor's restrictions in line with the API. Nothing for tokens already right. */
export function plan(onchain: Onchain[], entries: Map<string, Entry>): Action[] {
  const actions: Action[] = [];
  for (const o of onchain) {
    const entry = entries.get(o.token.toLowerCase());
    const want = entry ? entry.desired : desiredStatus(undefined);
    const symbol = entry?.symbol ?? null;
    if (want.status === "ACTIVE") {
      if (o.status !== STATUS.ACTIVE) actions.push({ kind: "clear", token: o.token, symbol, reason: want.reason });
    } else if (o.status !== STATUS[want.status] || o.reason !== want.reason) {
      actions.push({ kind: "restrict", token: o.token, symbol, status: want.status, reason: want.reason });
    }
  }
  return actions;
}

/** How old the API's data is, from the response headers. */
export type Freshness = { ok: true; asOf: number; ageSec: number } | { ok: false; reason: string };

type Headers = { get(name: string): string | null };

/**
 * The data time a heartbeat may claim, from when the request was sent (`fetchedAt`, unix seconds) and the response
 * headers. The body carries no timestamp and is served through a CDN, so:
 * - `Age` (seconds in a cache) is subtracted. A malformed one fails.
 * - With no `Age`, a response the CDN marks as a cache hit (or a stale `Warning`) can't be dated: it fails.
 * - `Date` (when the origin produced the response; caches pass it through) is required and caps the result. A
 *   missing or malformed one fails: every response observed carries one, so its absence means something changed.
 * - Data older than `maxDataAgeSec` fails.
 * A failed check means no heartbeat: buys stop once the last good one is older than the registry's maxMonitorAge.
 */
export function dataTime(fetchedAt: number, headers: Headers, maxDataAgeSec: number): Freshness {
  let asOf = fetchedAt;
  const age = headers.get("age");
  if (age !== null) {
    if (!/^\d+$/.test(age.trim())) return { ok: false, reason: `malformed Age header "${age}"` };
    asOf -= Number(age.trim());
  } else {
    const xCache = headers.get("x-cache") ?? "";
    const cf = headers.get("cf-cache-status") ?? "";
    const warning = headers.get("warning") ?? "";
    if (/hit/i.test(xCache) || /hit|stale|updating/i.test(cf) || /\b11[0-3]\b/.test(warning)) {
      return { ok: false, reason: "a cached response with no Age header: its data time is unknown" };
    }
  }
  const date = headers.get("date");
  if (date === null) return { ok: false, reason: "no Date header: the data can't be dated" };
  const ms = Date.parse(date);
  if (Number.isNaN(ms)) return { ok: false, reason: `malformed Date header "${date}"` };
  asOf = Math.min(asOf, Math.floor(ms / 1000));
  const ageSec = fetchedAt - asOf;
  if (ageSec > maxDataAgeSec) return { ok: false, reason: `data is ${ageSec}s old, over the ${maxDataAgeSec}s limit` };
  return { ok: true, asOf, ageSec: Math.max(0, ageSec) };
}
