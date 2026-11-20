import { describe, expect, it } from "vitest";
import { DatasetSource } from "./dataset-source";
import { buildFixture, FIXTURE_AS_OF } from "./fixture";
import { flags } from "./stats";

const source = new DatasetSource(buildFixture());

describe("fixture dataset", () => {
  it("is deterministic and has the planned cast", () => {
    const a = buildFixture();
    const b = buildFixture();
    expect(a.traders.map((t) => t.address)).toEqual(b.traders.map((t) => t.address));
    expect(a.traders).toHaveLength(40);
    expect(a.asOf).toBe(FIXTURE_AS_OF);
    expect(a.tickers.map((t) => t.symbol)).toEqual(["NVDA", "TSLA", "AAPL", "GOOGL", "MSFT", "AMZN", "META", "AMD", "COIN", "SPY"]);
    expect(a.traders.filter((t) => t.trades.length === 1)).toHaveLength(1);
    expect(a.traders.filter((t) => flags(t).length > 0)).toHaveLength(2);
  });
});

describe("DatasetSource", () => {
  it("ranks by Copy fit by default and leaves flagged wallets out", async () => {
    const r = await source.list({ period: "30d", sort: "fit" });
    expect(r.total).toBe(38);
    expect(r.rows.every((t) => t.flags.length === 0)).toBe(true);
    for (let i = 1; i < r.rows.length; i++) expect(r.rows[i - 1].copyFit).toBeGreaterThanOrEqual(r.rows[i].copyFit);
  });
  it("still opens flagged wallets by address, with the reasons", async () => {
    const bot = source.records().find((t) => t.isContract)!;
    const p = await source.get(bot.address);
    expect(p.indexed).toBe(true);
    expect(p.trader.flags.map((f) => f.kind)).toContain("contract");
  });
  it("opens an address it has never seen, empty", async () => {
    const p = await source.get("0x000000000000000000000000000000000000dEaD");
    expect(p.indexed).toBe(false);
    expect(p.trades).toEqual([]);
    expect(p.trader.copyFit).toBe(0);
  });
  it("filters and pages", async () => {
    const claimed = await source.list({ period: "30d", sort: "fit", filters: { claimedOnly: true } });
    expect(claimed.rows.every((t) => t.claimed)).toBe(true);
    const page = await source.list({ period: "30d", sort: "pnl", cursor: 10, limit: 10 });
    expect(page.firstRank).toBe(11);
    expect(page.rows).toHaveLength(10);
  });
  it("ranks a ticker board by PnL on that ticker only", async () => {
    const b = await source.byTicker("nvda", { period: "90d" });
    expect(b?.ticker.symbol).toBe("NVDA");
    expect(b?.price).toBeGreaterThan(0);
    expect(b?.rows.every((t) => t.stats.topTickers.every((s) => s === "NVDA"))).toBe(true);
    expect(await source.byTicker("XYZ", { period: "90d" })).toBeNull();
  });
  it("finds claimed handles with or without @", async () => {
    expect((await source.search("@nvda_maxi"))[0]?.handle).toBe("nvda_maxi");
    expect((await source.search("nvda_m"))[0]?.handle).toBe("nvda_maxi");
  });
  it("suggests established traders", async () => {
    const s = await source.suggestions(3, 60);
    expect(s).toHaveLength(3);
    expect(s.every((t) => t.stats.historyDays >= 60)).toBe(true);
  });
});

describe("names", () => {
  it("prefers a claimed handle, then ENS, then the nickname", async () => {
    const { displayName, walletName } = await import("./names");
    const a = "0x0ffa000000000000000000000000000000034b9a" as const;
    expect(displayName(a, { handle: "ada", ens: "ada.eth" })).toBe("@ada");
    expect(displayName(a, { ens: "ada.eth" })).toBe("ada.eth");
    expect(displayName(a)).toBe(walletName(a));
  });
  it("uses two bytes of the address over 256 × 256 words", async () => {
    const { ADJECTIVES, NOUNS, walletName } = await import("./names");
    expect(new Set(ADJECTIVES).size).toBe(256);
    expect(new Set(NOUNS).size).toBe(256);
    expect(walletName("0x0000000000000000000000000000000000000000")).toBe(`${ADJECTIVES[0]} ${NOUNS[0]}`);
    expect(walletName("0xffff000000000000000000000000000000000000")).toBe(`${ADJECTIVES[255]} ${NOUNS[255]}`);
    // The two wallets that both used to be "Steady Bison" now differ.
    expect(walletName("0x0ffa000000000000000000000000000000000000")).not.toBe(walletName("0x30fa000000000000000000000000000000000000"));
  });
  it("labels each trader with where its name came from", async () => {
    const p = await source.get(source.records().find((r) => r.handle)!.address);
    expect(p.trader.nameSource).toBe("handle");
    const n = await source.get("0x000000000000000000000000000000000000dEaD");
    expect(n.trader.nameSource).toBe("nickname");
  });
});
