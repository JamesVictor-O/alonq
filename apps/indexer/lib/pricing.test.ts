import { describe, expect, it } from "vitest";
import { ethUsdFromPool, isContractCode, markPrice, poolLiquidityUsd, price0in1, tokenPriceInQuote, tradeFromSwap } from "./pricing";

/** sqrtPriceX96 for a human price of currency0 in currency1. */
const sqrtFor = (p01: number, d0: number, d1: number) => BigInt(Math.round(Math.sqrt(p01 / 10 ** (d0 - d1)) * 2 ** 96));

describe("prices", () => {
  it("reads ETH/USD from an ETH/USDG pool", () => {
    expect(ethUsdFromPool(sqrtFor(1760, 18, 6))).toBeCloseTo(1760, 6);
  });
  it("prices a Stock Token in its quote, whichever side it sits on", () => {
    // ETH (currency0) / NVDA (currency1): 1 ETH = 12 NVDA → 1 NVDA = 1/12 ETH.
    expect(tokenPriceInQuote(sqrtFor(12, 18, 18), { tokenIs0: false, decimals0: 18, decimals1: 18 })).toBeCloseTo(1 / 12, 9);
    // NVDA (currency0) / USDG (currency1): 1 NVDA = 146 USDG.
    expect(tokenPriceInQuote(sqrtFor(146, 18, 6), { tokenIs0: true, decimals0: 18, decimals1: 6 })).toBeCloseTo(146, 6);
    expect(price0in1(sqrtFor(2, 18, 18), 18, 18)).toBeCloseTo(2, 9);
  });
});

describe("tradeFromSwap", () => {
  const ethNvda = { tokenIs0: false, decimals0: 18, decimals1: 18 };
  const nvdaUsdg = { tokenIs0: true, decimals0: 18, decimals1: 6 };
  it("is a buy when the swapper receives the Stock Token", () => {
    // Paid 0.1 ETH (−), received 1.2 NVDA (+).
    const t = tradeFromSwap(-(10n ** 17n), 12n * 10n ** 17n, ethNvda);
    expect(t).toMatchObject({ side: "buy" });
    expect(t!.qty).toBeCloseTo(1.2);
    expect(t!.priceInQuote).toBeCloseTo(0.1 / 1.2);
  });
  it("is a sell when the swapper pays the Stock Token", () => {
    // Paid 2 NVDA (−, currency0), received 292 USDG (+).
    const t = tradeFromSwap(-2n * 10n ** 18n, 292n * 10n ** 6n, nvdaUsdg);
    expect(t).toMatchObject({ side: "sell", qty: 2, priceInQuote: 146 });
  });
  it("ignores swaps that move no tokens", () => {
    expect(tradeFromSwap(0n, 5n, ethNvda)).toBeNull();
  });
});

describe("poolLiquidityUsd", () => {
  it("values both virtual reserves", () => {
    // NVDA/USDG at $100: L = 1e18·1e6-scaled so reserves are 1,000 NVDA and 100,000 USDG → $200,000.
    const sqrt = sqrtFor(100, 18, 6);
    const s = Number(sqrt) / 2 ** 96;
    const L = BigInt(Math.round(1000 * 1e18 * s));
    expect(poolLiquidityUsd(L, sqrt, { tokenIs0: true, decimals0: 18, decimals1: 6 }, 100, 1)).toBeCloseTo(200_000, -2);
  });
});

describe("isContractCode", () => {
  it("treats empty code and EIP-7702 delegations as wallets", () => {
    expect(isContractCode("0x")).toBe(false);
    expect(isContractCode(undefined)).toBe(false);
    expect(isContractCode("0xef0100" + "ab".repeat(20))).toBe(false);
    expect(isContractCode("0x6080604052")).toBe(true);
  });
});

describe("markPrice", () => {
  it("uses the pool price when the pool still has liquidity and agrees with the fill", () => {
    expect(markPrice(160, 10n, 158)).toBe(160);
  });
  it("falls back to the fill price when the swap emptied the in-range liquidity", () => {
    expect(markPrice(3.4e50, 0n, 158.55)).toBe(158.55);
  });
  it("falls back to the fill price when the pool price is far off the fill", () => {
    expect(markPrice(1_000, 10n, 158)).toBe(158);
    expect(markPrice(10, 10n, 158)).toBe(158);
  });
  it("has no price without liquidity or a fill", () => {
    expect(markPrice(3.4e50, 0n, null)).toBeNull();
    expect(markPrice(160, 10n, null)).toBe(160);
  });
});
