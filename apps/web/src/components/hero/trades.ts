/**
 * Illustrative trades for the hero tapes, copied from docs/prototypes/hero.html.
 * Not real data: the tapes' accessible name calls them a simulated preview.
 */

type Base = {
  side: "BUY" | "SELL";
  ticker: string;
  qty: string;
  price: string;
};

/** The follower vault copied the trade at its own size. */
export type CopiedTrade = Base & { copy: { qty: string; price: string; lag: string } };
/** The follower vault refused the trade; `skip` says why. */
export type SkippedTrade = Base & { skip: string };
export type Trade = CopiedTrade | SkippedTrade;

export const isSkipped = (t: Trade): t is SkippedTrade => "skip" in t;

export const trades: readonly Trade[] = [
  { side: "BUY", ticker: "NVDA", qty: "12.00", price: "181.40", copy: { qty: "1.20", price: "181.43", lag: "1.1s" } },
  { side: "BUY", ticker: "TSLA", qty: "4.00", price: "412.10", copy: { qty: "0.40", price: "412.18", lag: "1.2s" } },
  { side: "SELL", ticker: "NVDA", qty: "6.00", price: "183.02", copy: { qty: "0.60", price: "182.99", lag: "1.1s" } },
  { side: "BUY", ticker: "AAPL", qty: "20.00", price: "231.90", skip: "Pool +1.6% vs Chainlink price" },
  { side: "BUY", ticker: "MSFT", qty: "3.00", price: "507.30", copy: { qty: "0.30", price: "507.36", lag: "1.3s" } },
];

/** Seconds between the leader's fill and the follower's copy, as shown by the ring. */
export const LAG = 1.1;
