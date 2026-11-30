import Link from "next/link";
import { LoaderFallback } from "@/components/loader/shape-loader";

/** While a board loads: the loader, centred in a card as tall as `rows` rows of the board, so nothing jumps. */
export function BoardLoader({ rows = 8, label = "Loading traders" }: { rows?: number; label?: string }) {
  return <LoaderFallback label={label} minHeight={rows * 69 + 32} className="rounded-[24px] bg-card" />;
}

export function BoardEmpty({ resetHref = "/traders" }: { resetHref?: string }) {
  return (
    <div className="rounded-[24px] bg-card px-6 py-14 text-center">
      <p className="m-0 text-[19px] font-semibold">No traders match these filters</p>
      <p className="m-0 mb-6 mt-2 text-[15px] text-body">Try a longer period or fewer filters.</p>
      <Link href={resetHref} className="inline-flex h-11 items-center rounded-2xl border border-hairline bg-card px-5 text-[14.5px] font-semibold hover:border-forest">
        Reset filters
      </Link>
    </div>
  );
}
