/**
 * Every number behind the site ↔ app page transition, in seconds unless noted. Tune them here.
 *
 * Timeline (direction "up", site → app; "down" mirrors the y values):
 *   0.00  old page shrinks to a card (SHRINK)            stage elements fade in at STAGE_IN_AT
 *   0.40  old card slides out, yPercent −110 (SLIDE)
 *   0.90  new card slides in from +110 (SLIDE)            stage elements fade out STAGE_OUT_BEFORE_END before it lands
 *   1.65  new card expands to full screen (EXPAND)
 *   2.25  done
 * The new card waits for the new route to mount (up to READY_TIMEOUT_MS), so a slow route holds the stage longer.
 */
export const T = {
  /** Card size and corner radius while a page is in flight. */
  CARD_SCALE: 0.84,
  CARD_RADIUS: 28,
  /** How far a card travels, as a percent of its own (viewport) height. */
  TRAVEL: 110,

  SHRINK: 0.55,
  /** When the old card starts sliding out, from the start of the shrink. */
  SLIDE_OUT_AT: 0.4,
  SLIDE: 0.75,
  /** When the new card starts sliding in, from the start of the old card's slide. */
  IN_AFTER_OUT: 0.5,
  EXPAND: 0.6,
  EASE: "power3.inOut",

  /** Stage mark, label and crosshairs. */
  STAGE_IN_AT: 0.25,
  STAGE_FADE: 0.3,
  STAGE_OUT_BEFORE_END: 0.4,
  /** One lap of the loader: the coin goes round, the ring chases a beat behind. */
  LOADER_LAP: 1.3,
  LOADER_LAG: 0.16,

  /** If the new route hasn't mounted by then, finish anyway (milliseconds, from the click). */
  READY_TIMEOUT_MS: 8000,

  /** prefers-reduced-motion: a plain cross-fade of the new page. */
  REDUCED_FADE: 0.15,
} as const;

export const LABELS = { up: "Opening your dashboard", down: "Back to alonq" } as const;

/**
 * Page changes inside the dashboard (the shell stays still; only <main> moves). Seconds; offsets are from the
 * moment the new page mounts. Count-ups, chart growth and line draws play on the first visit of a page only.
 */
export const DASH = {
  OUT: 0.15,
  OUT_Y: 6,
  OUT_EASE: "power2.in",
  /** If an in-app click doesn't lead to a new page by then, bring the old page back (ms). */
  OUT_GIVE_UP_MS: 1500,

  EASE: "power3.out",
  HEAD: { y: 14, duration: 0.45, stagger: 0.06, at: 0 },
  CARD: { y: 18, duration: 0.5, stagger: 0.06, at: 0.08 },
  ROW: { y: 10, duration: 0.4, stagger: 0.05, at: 0.22, cap: 12 },
  BAR: { duration: 0.55, stagger: 0.025, at: 0.2, ease: "power2.out" },
  SEG: { duration: 0.6, stagger: 0.08, at: 0.25 },
  LINE: { duration: 0.7, stagger: 0.08, at: 0.25 },
  COUNT: { duration: 0.8, at: 0.12, ease: "power2.out" },
  /** Data that arrives later than this after the page mounted just appears. Milliseconds. */
  LATE_MS: 2000,

  HIGHLIGHT: { duration: 0.45, ease: "power3.out" },
} as const;
