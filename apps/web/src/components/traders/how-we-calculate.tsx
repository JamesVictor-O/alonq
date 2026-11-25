/**
 * "How we calculate this": a native popover (no JS), so it works before hydration and is keyboard and
 * screen-reader friendly. Keep in step with the comments in lib/traders/stats.ts.
 */
export function HowWeCalculate({ id = "how-we-calculate" }: { id?: string }) {
  return (
    <>
      <button
        type="button"
        popoverTarget={id}
        className="text-[13px] text-muted underline decoration-1 underline-offset-4 hover:text-forest"
      >
        How we calculate this
      </button>
      <div
        id={id}
        popover="auto"
        className="m-auto w-[min(560px,calc(100vw-32px))] rounded-[24px] bg-card p-6 text-[14.5px] leading-relaxed text-body backdrop:bg-forest/40 sm:p-8"
      >
        <h2 className="m-0 mb-4 text-[20px] font-semibold text-forest">How we calculate this</h2>
        <ul className="m-0 flex list-none flex-col gap-3 p-0">
          <li>
            <strong className="text-forest">PnL</strong> is realized plus unrealized profit, using each wallet&apos;s average
            cost per stock, over the period you pick. Percentages are of the most money the wallet had in Stock Tokens
            during that period.
          </li>
          <li>
            <strong className="text-forest">Copied PnL</strong> replays every trade as an ALONQ vault would, with the
            same maths as the contracts: about a block later at the next block&apos;s pool price, checked against the
            real price (1% on weekdays, 2% against Friday&apos;s close on weekends), skipping copies under $5 at a 10%
            share, and the same proportional size otherwise. It leaves out fees, gas and personal rules like caps.
          </li>
          <li>
            <strong className="text-forest">Win rate</strong> is the share of fully closed positions that made money. We
            hide it below 10 closed positions.
          </li>
          <li>
            <strong className="text-forest">Max drawdown</strong> is the biggest fall from a peak in the wallet&apos;s value
            over the period.
          </li>
          <li>
            <strong className="text-forest">Copy fit</strong> (0–100) weighs 30-day copied PnL (30), 90-day drawdown (20),
            history of at least 30 days (15), median hold time with holds under an hour scoring zero (15), trade size
            against pool liquidity (10) and the share of profitable weeks (10).
          </li>
          <li>
            Wallets that look like bots are left out of rankings: contracts, more than 150 trades a day, buying and
            selling in one block, or repeated round trips with the same counterparty.
          </li>
        </ul>
        <button
          type="button"
          popoverTarget={id}
          popoverTargetAction="hide"
          className="mt-6 h-11 rounded-2xl border border-hairline px-5 text-[14px] font-semibold text-forest hover:border-forest"
        >
          Close
        </button>
      </div>
    </>
  );
}
