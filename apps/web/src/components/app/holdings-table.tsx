import { formatUnits } from "viem";
import { fmtUsd } from "@/lib/format";
import type { VaultView } from "./use-vaults";

/**
 * A vault's Stock Tokens in shares (balanceOfUI, so a split shows correctly) valued at the feed price, then its
 * USDG cash. Shared by Overview and the vault page.
 */
export function HoldingsTable({ vault: v }: { vault: VaultView }) {
  return (
    <table className="w-full border-collapse text-[14.5px]">
      <caption className="sr-only">Holdings</caption>
      <thead>
        <tr className="text-left text-[12.5px] text-muted">
          <th scope="col" className="pb-2 font-normal">Asset</th>
          <th scope="col" className="pb-2 text-right font-normal">Shares</th>
          <th scope="col" className="hidden pb-2 text-right font-normal sm:table-cell">Price</th>
          <th scope="col" className="pb-2 text-right font-normal">Value</th>
        </tr>
      </thead>
      <tbody>
        {v.positions.map((p) => (
          <tr key={p.token} data-anim="row" className="border-t border-hairline">
            <td className="py-3 font-semibold">
              {p.symbol}
              {p.mode === "held" && <span className="ml-2 text-[12px] font-normal text-muted">last real price</span>}
              {p.mode === null && <span className="ml-2 text-[12px] font-normal text-muted">price stale</span>}
            </td>
            <td className="tabular-nums py-3 text-right">{Number(formatUnits(p.shares, p.decimals)).toLocaleString("en-US", { maximumFractionDigits: 4 })}</td>
            <td className="tabular-nums hidden py-3 text-right sm:table-cell">{fmtUsd(p.price)}</td>
            <td className="tabular-nums py-3 text-right">{fmtUsd(p.value)}</td>
          </tr>
        ))}
        <tr data-anim="row" className="border-t border-hairline">
          <td className="py-3 font-semibold">
            USDG <span className="ml-1 text-[12px] font-normal text-muted">cash</span>
          </td>
          <td className="tabular-nums py-3 text-right">{Number(formatUnits(v.cash, 6)).toLocaleString("en-US", { maximumFractionDigits: 2 })}</td>
          <td className="tabular-nums hidden py-3 text-right sm:table-cell">$1.00</td>
          <td className="tabular-nums py-3 text-right">{fmtUsd(v.cash)}</td>
        </tr>
      </tbody>
    </table>
  );
}
