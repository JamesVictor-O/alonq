import { describe, expect, it } from "vitest";
import { dataTime, desiredStatus, indexAssets, plan, reasonCode, STATUS, untrustworthy, type ApiAsset } from "./monitor-policy";

const TRADABLE = { whole: "TRADING_STATUS_TRADABLE", fractional: "TRADING_STATUS_TRADABLE" };
const NVDA = "0x00000000000000000000000000000000000000aa";

function asset(over: Partial<ApiAsset> = {}): ApiAsset {
  return {
    tokenSymbol: "NVDA",
    deployments: [{ contractAddress: NVDA.toUpperCase().replace("0X", "0x"), chainId: 4663 }],
    status: "ASSET_STATUS_ACTIVE",
    currentMultiplier: "1.000000000000000000",
    pendingMultiplier: "",
    tradingCapabilities: { market: TRADABLE, extended: TRADABLE, overnight: TRADABLE },
    ...over,
  };
}

describe("desiredStatus", () => {
  it("an active, tradable asset is ACTIVE", () => {
    expect(desiredStatus(asset())).toEqual({ status: "ACTIVE", reason: "ASSET_STATUS_ACTIVE" });
  });

  it("a token the API no longer lists is CLOSING_ONLY", () => {
    expect(desiredStatus(undefined)).toEqual({ status: "CLOSING_ONLY", reason: "NOT_IN_ASSET_LIST" });
  });

  it("any asset status but ACTIVE halts, naming the status", () => {
    expect(desiredStatus(asset({ status: "ASSET_STATUS_INACTIVE" }))).toEqual({ status: "HALTED", reason: "ASSET_STATUS_INACTIVE" });
    expect(desiredStatus(asset({ status: "" }))).toEqual({ status: "HALTED", reason: "ASSET_STATUS_UNKNOWN" });
  });

  it("untradable in every session halts; in one session, closing-only", () => {
    const off = { whole: "TRADING_STATUS_UNTRADABLE" };
    expect(desiredStatus(asset({ tradingCapabilities: { market: off, extended: off, overnight: off } })).status).toBe("HALTED");
    expect(desiredStatus(asset({ tradingCapabilities: { market: TRADABLE, extended: TRADABLE, overnight: off } }))).toEqual({
      status: "CLOSING_ONLY",
      reason: "OVERNIGHT_UNTRADABLE",
    });
  });

  it("an unknown capability value or a missing session restricts", () => {
    const odd = { whole: "TRADING_STATUS_POSITION_CLOSING_ONLY" };
    expect(desiredStatus(asset({ tradingCapabilities: { market: odd, extended: TRADABLE, overnight: TRADABLE } }))).toEqual({
      status: "CLOSING_ONLY",
      reason: "MARKET_POSITION_CLOSING_ONLY",
    });
    expect(desiredStatus(asset({ tradingCapabilities: { market: TRADABLE } })).reason).toBe("EXTENDED_UNKNOWN");
    expect(desiredStatus(asset({ tradingCapabilities: undefined })).reason).toBe("MARKET_UNKNOWN");
  });

  it("fractional-only restrictions aren't enforced", () => {
    const wholeOnly = { whole: "TRADING_STATUS_TRADABLE", fractional: "TRADING_STATUS_UNTRADABLE" };
    expect(desiredStatus(asset({ tradingCapabilities: { market: wholeOnly, extended: wholeOnly, overnight: wholeOnly } })).status).toBe(
      "ACTIVE",
    );
  });

  it("a pending multiplier change is closing-only", () => {
    expect(desiredStatus(asset({ pendingMultiplier: "2.000000000000000000" }))).toEqual({
      status: "CLOSING_ONLY",
      reason: "MULTIPLIER_PENDING",
    });
    expect(desiredStatus(asset({ pendingMultiplier: "1.000000000000000000" })).status).toBe("ACTIVE");
  });
});

describe("reasonCode", () => {
  it("fits bytes32 and stays plain ASCII", () => {
    expect(reasonCode("asset status: weird/value — extra long text here")).toMatch(/^[A-Z0-9_]{1,32}$/);
  });
});

describe("plan", () => {
  const assets = (a: ApiAsset) => indexAssets([a], 4663).entries;

  it("does nothing when the chain already agrees", () => {
    expect(plan([{ token: NVDA, status: STATUS.ACTIVE, reason: "" }], assets(asset()))).toEqual([]);
    const halted = asset({ status: "ASSET_STATUS_INACTIVE" });
    expect(plan([{ token: NVDA, status: STATUS.HALTED, reason: "ASSET_STATUS_INACTIVE" }], assets(halted))).toEqual([]);
  });

  it("restricts, re-restricts on a new reason, and clears its own restriction", () => {
    const halted = asset({ status: "ASSET_STATUS_INACTIVE" });
    expect(plan([{ token: NVDA, status: STATUS.ACTIVE, reason: "" }], assets(halted))).toEqual([
      { kind: "restrict", token: NVDA, symbol: "NVDA", status: "HALTED", reason: "ASSET_STATUS_INACTIVE" },
    ]);
    expect(plan([{ token: NVDA, status: STATUS.HALTED, reason: "UNTRADABLE" }], assets(halted))[0]).toMatchObject({ kind: "restrict" });
    expect(plan([{ token: NVDA, status: STATUS.CLOSING_ONLY, reason: "MULTIPLIER_PENDING" }], assets(asset()))).toEqual([
      { kind: "clear", token: NVDA, symbol: "NVDA", reason: "ASSET_STATUS_ACTIVE" },
    ]);
  });

  it("only matches deployments on the right chain", () => {
    const elsewhere = asset({ deployments: [{ contractAddress: NVDA, chainId: 1 }] });
    expect(plan([{ token: NVDA, status: STATUS.ACTIVE, reason: "" }], indexAssets([elsewhere], 4663).entries)[0]).toMatchObject({
      kind: "restrict",
      reason: "NOT_IN_ASSET_LIST",
    });
  });
});

// ------------------------------------------------------------------- security review regressions

const ACTIVE_ONCHAIN = [{ token: NVDA, status: STATUS.ACTIVE, reason: "" }];

describe("duplicate addresses (M2)", () => {
  const inactive = asset({ status: "ASSET_STATUS_INACTIVE" });

  it("restrict as DUPLICATE_ENTRY whatever the order", () => {
    for (const list of [
      [inactive, asset()],
      [asset(), inactive],
      [asset(), asset()],
    ]) {
      expect(plan(ACTIVE_ONCHAIN, indexAssets(list, 4663).entries)).toEqual([
        { kind: "restrict", token: NVDA, symbol: "NVDA", status: "CLOSING_ONLY", reason: "DUPLICATE_ENTRY" },
      ]);
    }
  });

  it("a third copy stays a duplicate, and other tokens are unaffected", () => {
    const other = asset({ tokenSymbol: "TSLA", deployments: [{ contractAddress: "0x00000000000000000000000000000000000000bb", chainId: 4663 }] });
    const { entries } = indexAssets([asset(), asset(), asset(), other], 4663);
    expect(entries.get(NVDA)?.desired.reason).toBe("DUPLICATE_ENTRY");
    expect(entries.get("0x00000000000000000000000000000000000000bb")?.desired.status).toBe("ACTIVE");
  });
});

describe("trading sessions the policy doesn't know (L2)", () => {
  it("a restriction in a new session restricts", () => {
    const caps = { market: TRADABLE, extended: TRADABLE, overnight: TRADABLE, weekend: { whole: "TRADING_STATUS_UNTRADABLE" } };
    expect(desiredStatus(asset({ tradingCapabilities: caps }))).toEqual({ status: "CLOSING_ONLY", reason: "WEEKEND_UNTRADABLE" });
  });

  it("a new session with no whole-share status restricts", () => {
    const caps = { market: TRADABLE, extended: TRADABLE, overnight: TRADABLE, allday: { fractional: "TRADING_STATUS_TRADABLE" } };
    expect(desiredStatus(asset({ tradingCapabilities: caps })).reason).toBe("ALLDAY_UNKNOWN");
  });

  it("untradable in every session, new ones included, halts", () => {
    const off = { whole: "TRADING_STATUS_UNTRADABLE" };
    expect(desiredStatus(asset({ tradingCapabilities: { market: off, extended: off, overnight: off, weekend: off } })).status).toBe("HALTED");
  });

  it("a new tradable session changes nothing", () => {
    const caps = { market: TRADABLE, extended: TRADABLE, overnight: TRADABLE, weekend: TRADABLE };
    expect(desiredStatus(asset({ tradingCapabilities: caps })).status).toBe("ACTIVE");
  });
});

describe("malformed entries (L3)", () => {
  const good = (n: string) => asset({ tokenSymbol: n, deployments: [{ contractAddress: `0x${n.padStart(40, "0")}`, chainId: 4663 }] });

  it("restrict that token as MALFORMED and leave valid tokens alone", () => {
    const bad = { ...asset(), tradingCapabilities: { market: { whole: 1 }, extended: TRADABLE, overnight: TRADABLE } };
    const { entries, malformed } = indexAssets([bad, good("1"), good("2")], 4663);
    expect(entries.get(NVDA)?.desired).toEqual({ status: "CLOSING_ONLY", reason: "MALFORMED" });
    expect(entries.get(`0x${"1".padStart(40, "0")}`)?.desired.status).toBe("ACTIVE");
    expect(malformed).toBe(1);
  });

  it("covers every field the policy reads", () => {
    const cases: unknown[] = [
      { ...asset(), status: 7 },
      { ...asset(), tokenSymbol: null },
      { ...asset(), pendingMultiplier: 2 },
      { ...asset(), currentMultiplier: {} },
      { ...asset(), tradingCapabilities: "TRADABLE" },
      { ...asset(), tradingCapabilities: { market: "TRADABLE" } },
      { ...asset(), tradingCapabilities: { market: { whole: TRADABLE.whole, fractional: false } } },
      { ...asset(), deployments: [{ contractAddress: "0x1234", chainId: 4663 }, { contractAddress: NVDA, chainId: 4663 }] },
    ];
    for (const c of cases) expect(indexAssets([c], 4663).entries.get(NVDA)?.desired.reason ?? "unidentified").toMatch(/MALFORMED/);
  });

  it("an entry whose address can't be read is counted, and its token reads as missing", () => {
    const index = indexAssets([{ ...asset(), deployments: [{ chainId: 4663 }] }, "junk", null, good("1")], 4663);
    expect(index.malformed).toBe(3);
    expect(plan(ACTIVE_ONCHAIN, index.entries)[0]).toMatchObject({ kind: "restrict", reason: "NOT_IN_ASSET_LIST" });
  });

  it("entries for other chains only are ignored, not malformed", () => {
    const elsewhere = asset({ deployments: [{ contractAddress: NVDA, chainId: 1 }] });
    expect(indexAssets([elsewhere, good("1")], 4663).malformed).toBe(0);
  });

  it("a response that's mostly malformed, or has nothing for this chain, is untrustworthy", () => {
    expect(untrustworthy(indexAssets([good("1"), good("2"), "x"], 4663))).toBeNull();
    expect(untrustworthy(indexAssets([good("1"), "x", "y"], 4663))).toMatch(/2 of 3 entries malformed/);
    expect(untrustworthy(indexAssets([asset({ deployments: [{ contractAddress: NVDA, chainId: 1 }] })], 4663))).toMatch(/no Stock Tokens/);
    expect(untrustworthy(indexAssets([], 4663))).toMatch(/no Stock Tokens/);
  });
});

describe("data time from response headers (M1)", () => {
  const NOW = 1_800_000_000;
  const h = (o: Record<string, string>) => ({ get: (k: string) => o[k.toLowerCase()] ?? null });
  const http = (sec: number) => new Date(sec * 1000).toUTCString();

  it("an origin response is dated when the request was sent", () => {
    expect(dataTime(NOW, h({ date: http(NOW) }), 600)).toEqual({ ok: true, asOf: NOW, ageSec: 0 });
    expect(dataTime(NOW, h({ "x-cache": "Miss from cloudfront", date: http(NOW) }), 600)).toEqual({ ok: true, asOf: NOW, ageSec: 0 });
  });

  it("a cached response is dated back by its Age", () => {
    expect(dataTime(NOW, h({ "x-cache": "Hit from cloudfront", age: "120", date: http(NOW - 120) }), 600)).toEqual({ ok: true, asOf: NOW - 120, ageSec: 120 });
  });

  it("the origin's Date caps it: a cache that under-reports Age doesn't make old data fresh", () => {
    expect(dataTime(NOW, h({ age: "5", date: http(NOW - 300) }), 600)).toEqual({ ok: true, asOf: NOW - 300, ageSec: 300 });
  });

  it("a Date ahead of our clock never makes data newer than the request", () => {
    expect(dataTime(NOW, h({ date: http(NOW + 3600) }), 600)).toEqual({ ok: true, asOf: NOW, ageSec: 0 });
  });

  it("stale data fails, by Age or by Date", () => {
    expect(dataTime(NOW, h({ age: "601", date: http(NOW) }), 600)).toMatchObject({ ok: false, reason: expect.stringMatching(/601s old/) });
    expect(dataTime(NOW, h({ date: http(NOW - 900) }), 600)).toMatchObject({ ok: false });
  });

  it("a cache hit with no Age can't be dated, so it fails", () => {
    expect(dataTime(NOW, h({ "x-cache": "Hit from cloudfront" }), 600)).toMatchObject({ ok: false, reason: expect.stringMatching(/no Age/) });
    expect(dataTime(NOW, h({ "cf-cache-status": "STALE" }), 600)).toMatchObject({ ok: false });
    expect(dataTime(NOW, h({ warning: '110 - "Response is Stale"' }), 600)).toMatchObject({ ok: false });
  });

  it("CloudFront's other cache states: a revalidated hit needs an Age too; a stale Warning with an Age is dated by it", () => {
    expect(dataTime(NOW, h({ "x-cache": "RefreshHit from cloudfront" }), 600)).toMatchObject({ ok: false });
    expect(dataTime(NOW, h({ "x-cache": "RefreshHit from cloudfront", age: "30", date: http(NOW - 30) }), 600)).toEqual({ ok: true, asOf: NOW - 30, ageSec: 30 });
    expect(dataTime(NOW, h({ warning: "110 - stale", age: "900" }), 600)).toMatchObject({ ok: false });
    expect(dataTime(NOW, h({ age: " 12 ", date: http(NOW) }), 600)).toEqual({ ok: true, asOf: NOW - 12, ageSec: 12 });
    expect(dataTime(NOW, h({ age: "12, 30" }), 600)).toMatchObject({ ok: false });
  });

  it("a missing Date fails, whatever else the response says", () => {
    const cases: Record<string, string>[] = [{}, { "x-cache": "Miss from cloudfront" }, { age: "0" }, { "x-cache": "Hit from cloudfront", age: "5" }];
    for (const headers of cases) {
      expect(dataTime(NOW, h(headers), 600)).toMatchObject({ ok: false, reason: expect.stringMatching(/no Date header/) });
    }
  });

  it("an Age is still subtracted when the Date is fresher than it implies", () => {
    expect(dataTime(NOW, h({ age: "300", date: http(NOW) }), 600)).toEqual({ ok: true, asOf: NOW - 300, ageSec: 300 });
    expect(dataTime(NOW, h({ age: "700", date: http(NOW) }), 600)).toMatchObject({ ok: false });
  });

  it("malformed Age or Date fails", () => {
    for (const age of ["-5", "1.5", "abc", ""]) expect(dataTime(NOW, h({ age }), 600)).toMatchObject({ ok: false });
    expect(dataTime(NOW, h({ date: "yesterday-ish" }), 600)).toMatchObject({ ok: false });
  });
});

