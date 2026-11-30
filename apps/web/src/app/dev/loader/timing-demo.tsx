"use client";

import { useState } from "react";
import { LoadingArea } from "@/components/loader/loading-area";

/** Dev only: a pretend load of a chosen length, through the same LoadingArea the app uses. */
export function TimingDemo() {
  const [loading, setLoading] = useState(false);
  const [last, setLast] = useState<number | null>(null);
  const load = (ms: number) => {
    setLast(ms);
    setLoading(true);
    window.setTimeout(() => setLoading(false), ms);
  };
  return (
    <section className="rounded-[24px] bg-card p-6">
      <h2 className="m-0 text-[18px] font-semibold">No flash, no flicker</h2>
      <p className="m-0 mb-4 mt-1 text-[14px] text-muted">
        A load under 150ms shows nothing; once shown, the loader stays at least 400ms.
      </p>
      <div className="mb-4 flex flex-wrap gap-2">
        {[100, 250, 1200].map((ms) => (
          <button
            key={ms}
            type="button"
            data-demo-load={ms}
            onClick={() => load(ms)}
            className="h-10 rounded-2xl border border-hairline px-4 text-[14px] font-semibold hover:border-forest"
          >
            Load for {ms}ms
          </button>
        ))}
      </div>
      <div data-demo-area>
        <LoadingArea loading={loading} label="Loading demo" minHeight={140}>
          <div className="grid min-h-[140px] place-items-center text-[15px] text-body">
            {last === null ? "Pick a load length." : `Loaded (${last}ms).`}
          </div>
        </LoadingArea>
      </div>
    </section>
  );
}
