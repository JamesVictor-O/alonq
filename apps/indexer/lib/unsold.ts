/**
 * Vault sales that couldn't run (AlonqVault `Skipped` with trade ID 0: stop-loss, sweep retry, close) as episodes.
 *
 * The sweep retries a blocked sale every few hours, and each try emits an event. Every try is stored (the
 * `vault_sale_attempt` table, append-only), but the activity list shows one row per episode: a vault that
 * couldn't sell one token for one reason. A repeat try with the same reason extends that row (attempt count,
 * last try); a different reason closes it and opens a new one; a sale, or the token leaving the vault, resolves it.
 */

/** The episode a vault/token pair has open, if any. */
export type OpenSale = { activityId: string; reason: number } | null;

/** What a new blocked try does: extend the open row, close it and open another, or open the first. */
export type BlockedStep = "extend" | "supersede" | "open";

export function onBlockedSale(open: OpenSale, reason: number): BlockedStep {
  if (!open) return "open";
  return open.reason === reason ? "extend" : "supersede";
}

/** Where an event sits in the chain. */
export type Position = { block: bigint; logIndex: number };

/**
 * Whether an event comes after the last one applied to a vault/token pair. Ponder delivers one chain's events in
 * order and rolls back on restarts and reorgs, but a replayed or older event must never extend, reopen or resolve
 * an episode twice, so each pair remembers the last event it applied and anything not after it is ignored.
 */
export function isAfter(last: Position | null, at: Position): boolean {
  if (!last) return true;
  return at.block > last.block || (at.block === last.block && at.logIndex > last.logIndex);
}

/** How an episode ended. */
export type Resolution = "sold" | "withdrawn" | "reason_changed";

/** The key for a vault/token pair. */
export const saleKey = (vault: string, token: string) => `${vault}-${token}`.toLowerCase();

/** A vault/token pair's state: the open episode (null when none) and the last event applied. */
export type SaleState = { activityId: string | null; reason: number | null; last: Position } | null;

/** An event for a vault/token pair: a blocked try (Skipped with trade 0), or the pair's sale or withdrawal. */
export type SaleEvent = { kind: "blocked"; id: string; reason: number; at: Position } | { kind: "resolved"; how: Resolution; at: Position };

/** What the handler writes. `close` resolves the previous episode as reason_changed before opening another. */
export type SaleEffect =
  | { kind: "ignore" }
  | { kind: "extend"; activityId: string }
  | { kind: "open"; activityId: string; close: string | null }
  | { kind: "resolve"; activityId: string | null; how: Resolution };

/**
 * The whole episode rule, so the indexer handler only executes it. Anything not after the last applied event is
 * ignored: a replay never adds a try, reopens or re-resolves an episode, and an older event can't undo a newer one.
 */
export function step(state: SaleState, ev: SaleEvent): { effect: SaleEffect; next: SaleState } {
  if (state && !isAfter(state.last, ev.at)) return { effect: { kind: "ignore" }, next: state };
  if (ev.kind === "resolved") {
    // Recorded even with nothing open, so an older blocked try seen later can't open an episode after the fact.
    return { effect: { kind: "resolve", activityId: state?.activityId ?? null, how: ev.how }, next: { activityId: null, reason: null, last: ev.at } };
  }
  const open = state?.activityId && state.reason !== null ? { activityId: state.activityId, reason: state.reason } : null;
  if (onBlockedSale(open, ev.reason) === "extend" && open) {
    return { effect: { kind: "extend", activityId: open.activityId }, next: { ...open, last: ev.at } };
  }
  return { effect: { kind: "open", activityId: ev.id, close: open?.activityId ?? null }, next: { activityId: ev.id, reason: ev.reason, last: ev.at } };
}

