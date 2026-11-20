"use client";

export default function ExploreError({ reset }: { error: Error; reset: () => void }) {
  return (
    <div className="mx-auto max-w-[1180px] py-6">
      <div role="alert" className="rounded-[24px] border border-persimmon/50 bg-card px-6 py-14 text-center">
        <p className="m-0 text-[22px] font-semibold">We couldn&apos;t load traders</p>
        <p className="m-0 mb-6 mt-2 text-[15px] text-body">The trader indexer didn&apos;t answer. If you&apos;re running locally, start it with <code className="font-mono">pnpm --filter indexer dev</code>.</p>
        <button type="button" onClick={reset} className="h-11 rounded-2xl bg-forest px-6 text-[14.5px] font-semibold text-volt">
          Try again
        </button>
      </div>
    </div>
  );
}
