import { formatUnits } from "viem";

const usd = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** USDG units (6 decimals) as dollars: 25000000n → "$25.00". */
export const fmtUsd = (units: bigint) => usd.format(Number(formatUnits(units, 6)));

/** Native token wei, to 4 decimals. */
export const fmtEth = (wei: bigint) => Number(formatUnits(wei, 18)).toLocaleString("en-US", { maximumFractionDigits: 4 });

export const shortAddr = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`;
