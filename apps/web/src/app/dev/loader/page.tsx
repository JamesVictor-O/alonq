import { notFound } from "next/navigation";
import { ShapeLoader } from "@/components/loader/shape-loader";
import { SHAPES, STILL_PATHS } from "@/components/loader/shapes";
import { TimingDemo } from "./timing-demo";

export const metadata = { title: "Loader", robots: { index: false } };

/** Dev only: the loader on its own, to compare with the reference before it replaces the app's skeletons. */
export default function LoaderPreview() {
  if (process.env.NODE_ENV === "production") notFound();

  return (
    <main className="mx-auto flex max-w-[960px] flex-col gap-10 px-6 py-12">
      <header>
        <h1 className="m-0 text-[30px] font-semibold tracking-[-0.015em]">Loader</h1>
        <p className="m-0 mt-1 text-[15px] text-muted">
          Eight shapes, 120ms morph and 220ms hold each, a 2.72s loop. Development only.
        </p>
      </header>

      <section className="grid gap-5 sm:grid-cols-2">
        <figure className="m-0 flex min-h-[260px] flex-col items-center justify-center rounded-[24px] bg-cream">
          <ShapeLoader size={60} label="Loading preview" />
          <figcaption className="mt-6 text-[13px] text-muted">On the page background, 60px</figcaption>
        </figure>
        <figure className="m-0 flex min-h-[260px] flex-col items-center justify-center rounded-[24px] bg-card">
          <ShapeLoader size={60} label="Loading preview" caption="Loading activity" />
          <figcaption className="mt-6 text-[13px] text-muted">On a card, with a caption</figcaption>
        </figure>
        <figure className="m-0 flex min-h-[260px] flex-col items-center justify-center rounded-[24px] bg-card">
          <ShapeLoader size={160} slowdown={6} label="Loading preview" />
          <figcaption className="mt-6 text-[13px] text-muted">160px, six times slower, to inspect the morphs</figcaption>
        </figure>
        <figure className="m-0 flex min-h-[260px] flex-col items-center justify-center rounded-[24px] bg-card">
          <ShapeLoader size={60} forceReducedMotion label="Loading preview" />
          <figcaption className="mt-6 text-[13px] text-muted">Reduced motion: a new shape every 800ms, no tween</figcaption>
        </figure>
      </section>

      <TimingDemo />

      <section>
        <h2 className="m-0 mb-4 text-[18px] font-semibold">The eight shapes, in order</h2>
        <ol className="m-0 grid list-none grid-cols-4 gap-4 p-0 sm:grid-cols-8">
          {SHAPES.map((s, i) => (
            <li key={s.name} className="flex flex-col items-center gap-2 rounded-2xl bg-card p-3">
              <svg viewBox="0 0 100 100" width={56} height={56} aria-hidden="true">
                <path d={STILL_PATHS[i]} fill="var(--color-forest)" />
              </svg>
              <span className="text-center text-[12px] text-muted">
                {i + 1}. {s.name}
              </span>
            </li>
          ))}
        </ol>
      </section>
    </main>
  );
}
