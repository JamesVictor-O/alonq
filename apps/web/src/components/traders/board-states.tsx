import Link from "next/link";

export function BoardSkeleton({ rows = 8 }: { rows?: number }) {
  return (
    <div aria-busy="true" aria-label="Loading traders" className="rounded-[24px] bg-card p-4">
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="flex items-center gap-4 border-t border-hairline py-4 first:border-t-0 motion-safe:animate-pulse">
          <div className="h-4 w-6 rounded bg-canvas" />
          <div className="h-5 w-40 rounded bg-canvas" />
          <div className="hidden h-5 w-24 rounded bg-canvas sm:block" />
          <div className="ml-auto h-9 w-12 rounded-full bg-canvas" />
        </div>
      ))}
    </div>
  );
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
