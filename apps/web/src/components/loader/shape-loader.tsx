import { STILL_PATHS, loopAnimation, steppedAnimation } from "./shapes";

type Props = {
  /** Pixel size of the shape (56–64 suits most places). */
  size?: number;
  /** What's loading, for screen readers: "Loading activity". */
  label?: string;
  /** Optional visible text under the shape. */
  caption?: string;
  className?: string;
  /** Dev only: slow the loop down to inspect the morphs (2 = half speed). */
  slowdown?: number;
  /** Dev only: show the reduced-motion version whatever the system setting. */
  forceReducedMotion?: boolean;
};

const LOOP = loopAnimation();
const STEPPED = steppedAnimation();

/**
 * The app's one loader: a flat forest-green shape morphing through eight shapes (shapes.ts), 340ms each.
 *
 * The morph is an SVG <animate> of the path's `d`, so it needs no JavaScript: it plays in server-rendered Suspense
 * fallbacks (which React leaves unhydrated while they show) as well as in client components, never re-renders React,
 * and stops when the element goes. Under prefers-reduced-motion, a second copy steps between the shapes every 800ms
 * with no tween. Server-safe.
 */
export function ShapeLoader({ size = 60, label = "Loading", caption, className = "", slowdown = 1, forceReducedMotion = false }: Props) {
  const loop = slowdown === 1 ? LOOP : loopAnimation(slowdown);
  const svg = (reduced: boolean, extra: string) => (
    <svg viewBox="0 0 100 100" width={size} height={size} aria-hidden="true" focusable="false" className={`block ${extra}`}>
      <path d={STILL_PATHS[0]} fill="var(--color-forest)">
        {reduced ? (
          <animate attributeName="d" dur={STEPPED.dur} repeatCount="indefinite" calcMode="discrete" keyTimes={STEPPED.keyTimes} values={STEPPED.values} />
        ) : (
          <animate
            attributeName="d"
            dur={loop.dur}
            repeatCount="indefinite"
            calcMode="spline"
            keyTimes={loop.keyTimes}
            keySplines={loop.keySplines}
            values={loop.values}
          />
        )}
      </path>
    </svg>
  );

  return (
    <div role="status" aria-live="polite" className={`flex flex-col items-center justify-center gap-3 ${className}`}>
      {forceReducedMotion ? (
        svg(true, "")
      ) : (
        <>
          {svg(false, "motion-reduce:hidden")}
          {svg(true, "hidden motion-reduce:block")}
        </>
      )}
      <span className="sr-only">{label}</span>
      {caption && (
        <p aria-hidden="true" className="m-0 text-[14px] text-muted">
          {caption}
        </p>
      )}
    </div>
  );
}

/**
 * A Suspense fallback: the loader centred in `minHeight`, appearing only after 150ms (a CSS delay, since React
 * doesn't run code in a fallback while it shows), so a fast stream shows nothing. Server-safe.
 */
export function LoaderFallback({ label, minHeight = 240, className = "" }: { label: string; minHeight?: number; className?: string }) {
  return (
    <div aria-busy="true" style={{ minHeight }} className={`grid place-items-center ${className}`}>
      <ShapeLoader label={label} className="loader-delayed" />
    </div>
  );
}
