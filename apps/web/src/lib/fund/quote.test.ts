import { describe, expect, it } from "vitest";
import { formatQuote, quoteExpired, readLifiQuote, readLifiStatus, QUOTE_TTL_MS } from "./quote";

// The shape of a real LI.FI quote: $20 USDC on Base → USDG on Robinhood Chain (fields trimmed).
const baseUsdc = {
  id: "q1",
  action: { fromChainId: 8453, fromToken: { symbol: "USDC", decimals: 6, priceUSD: "1" }, fromAmount: "20000000" },
  estimate: {
    toAmount: "19938630",
    toAmountMin: "19938630",
    fromAmountUSD: "20.00",
    approvalAddress: "0x1231DEB6f5749EF6cE6943a275A1D3E7486F4EaE",
    executionDuration: 4,
    feeCosts: [{ amountUSD: "0.0502" }],
    gasCosts: [{ amountUSD: "0.0023" }],
  },
  transactionRequest: { to: "0x1231DEB6f5749EF6cE6943a275A1D3E7486F4EaE", data: "0xabcd", value: "0x0", chainId: 8453 },
};

describe("funding quote", () => {
  it("reads a LI.FI quote into one plain screen", () => {
    const q = readLifiQuote(baseUsdc, "Base", 0);
    expect(q.toUsdg).toBe(19_938_630n);
    expect(q.approvalAddress).toBe("0x1231DEB6f5749EF6cE6943a275A1D3E7486F4EaE");
    expect(formatQuote(q, "Robinhood Chain")).toEqual({
      headline: "Move $20.00 USDC from Base → $19.94 USDG on Robinhood Chain",
      time: "Arrives in about 4 seconds.",
      costs: "Fees $0.05, network gas $0.00.",
      minimum: "You'll get at least $19.94 USDG, or the move is refunded.",
    });
  });
  it("shows ETH in ETH and dollars, and needs no approval", () => {
    const eth = {
      ...baseUsdc,
      action: { fromChainId: 1, fromToken: { symbol: "ETH", decimals: 18, priceUSD: "1700" }, fromAmount: "10000000000000000" },
      estimate: { ...baseUsdc.estimate, fromAmountUSD: "17.00", executionDuration: 90 },
    };
    const q = readLifiQuote(eth, "Ethereum", 0);
    expect(q.approvalAddress).toBeNull();
    expect(formatQuote(q, "Robinhood Chain").headline).toBe("Move 0.01 ETH ($17.00) from Ethereum → $19.94 USDG on Robinhood Chain");
    expect(formatQuote(q, "Robinhood Chain").time).toBe("Arrives in about 2 minutes.");
  });
  it("expires so a stale price is never confirmed", () => {
    const q = readLifiQuote(baseUsdc, "Base", 1_000);
    expect(quoteExpired(q, 1_000 + QUOTE_TTL_MS - 1)).toBe(false);
    expect(quoteExpired(q, 1_000 + QUOTE_TTL_MS)).toBe(true);
  });
});

describe("bridge status", () => {
  it("bridging until done", () => {
    expect(readLifiStatus({ status: "PENDING" })).toEqual({ phase: "bridging" });
    expect(readLifiStatus({ status: "NOT_FOUND" })).toEqual({ phase: "bridging" });
  });
  it("arrived with the amount", () => {
    expect(readLifiStatus({ status: "DONE", substatus: "COMPLETED", receiving: { amount: "19938630", txHash: "0xr" } })).toEqual({
      phase: "arrived",
      received: 19_938_630n,
      receiveTx: "0xr",
    });
  });
  it("explains a partial arrival, a refund and a failure in plain words", () => {
    expect(readLifiStatus({ status: "DONE", substatus: "PARTIAL", receiving: { token: { symbol: "USDC" } } })).toMatchObject({
      phase: "partial",
      message: expect.stringContaining("you received USDC instead of USDG"),
    });
    expect(readLifiStatus({ status: "DONE", substatus: "REFUNDED" })).toMatchObject({ phase: "refunded" });
    expect(readLifiStatus({ status: "FAILED", substatusMessage: "slippage" })).toMatchObject({
      phase: "failed",
      message: expect.stringContaining("The move failed: slippage."),
    });
  });
});
