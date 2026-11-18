"use client";

import { useRef, useState, type CSSProperties, type ReactNode } from "react";
import { gsap, useGSAP, ScrollTrigger, motionOK } from "@/lib/gsap";
import { useReducedMotion } from "@/lib/use-reduced-motion";
import { Reveal } from "@/components/motion/reveal";
import { ArrowText } from "@/components/site/arrow-text";
import {
  AXIS_SECONDS,
  LANES,
  LANE_PX,
  SWEEP_SLOWDOWN,
  formatClock,
  laneY,
  modes,
  xPercent,
  type EventKind,
  type ModeKey,
  type TraceEvent,
} from "./trace-data";

const AXIS_ROW = 30;
const PLOT_H = LANE_PX * LANES;
const GRID_STEP = 0.5;

const dot: Record<EventKind, string> = {
  default: "size-4 bg-forest",
  rx: "size-4 bg-plum",
  vt: "size-4 bg-volt outline-[1.5px] outline-forest outline-solid",
  bad: "size-4 bg-persimmon",
  poll: "size-2.5 border-2 border-persimmon",
};

/**
 * Header (heading + intro + A/B switch), the event trace and its results. One trade on one
 * clock: with Reactive it lands in about a second; with a bot it takes three, and someone
 * else holds a key. The playhead sweeps the active mode and loops while the trace is on screen.
 */
export function EventTrace({ heading, intro }: { heading: ReactNode; intro: ReactNode }) {
  const [modeKey, setModeKey] = useState<ModeKey>("reactive");
  const mode = modes[modeKey];
  const bot = modeKey === "bot";
  const reduced = useReducedMotion();
  const trace = useRef<HTMLDivElement>(null);

  useGSAP(
    (_, contextSafe) => {
      const mm = gsap.matchMedia();
      mm.add(motionOK, () => {
        const q = gsap.utils.selector(trace);
        const area = q("[data-area]")[0] as HTMLElement;
        const playhead = q("[data-playhead]")[0];
        const clockText = (q("[data-clock]")[0] as HTMLElement).firstChild as Text;
        const events = q("[data-ev]") as HTMLElement[];
        const links = q("[data-link]") as unknown as SVGPathElement[];
        const sweep = mode.end * SWEEP_SLOWDOWN;

        let tl: gsap.core.Timeline | undefined;
        let onScreen = false;
        let width = 0;

        // The playhead moves by transform, in px, so it is rebuilt whenever the plot resizes.
        const build = contextSafe!(() => {
          tl?.kill();
          const clock = { t: 0 };
          tl = gsap.timeline({ repeat: -1, repeatDelay: 1.4, paused: !onScreen });
          tl.set(events, { opacity: 0.18, scale: 1 })
            .set(links, { opacity: 0.15 })
            .set(clock, { t: 0 })
            .fromTo(playhead, { x: 0 }, { x: (width * mode.end) / AXIS_SECONDS, duration: sweep, ease: "none" }, 0)
            .to(
              clock,
              { t: mode.end, duration: sweep, ease: "none", onUpdate: () => void (clockText.nodeValue = formatClock(clock.t)) },
              0,
            );
          events.forEach((e) =>
            tl!.fromTo(
              e,
              { opacity: 0.18, scale: 0.85 },
              { opacity: 1, scale: 1, duration: 0.35, ease: "back.out(2.4)" },
              Number(e.dataset.t) * SWEEP_SLOWDOWN,
            ),
          );
          links.forEach((l) => tl!.to(l, { opacity: 1, duration: 0.25 }, Number(l.dataset.t) * SWEEP_SLOWDOWN - 0.1));
          tl.to({}, { duration: 0.01 });
        });

        const ro = new ResizeObserver(() => {
          if (area.clientWidth === width) return;
          width = area.clientWidth;
          build();
        });
        ro.observe(area);

        // Loop only while the trace is on screen.
        const watch = ScrollTrigger.create({
          trigger: trace.current,
          start: "top 85%",
          end: "bottom top",
          onToggle: (self) => {
            onScreen = self.isActive;
            if (onScreen) tl?.play();
            else tl?.pause();
          },
        });
        onScreen = watch.isActive;
        if (onScreen) tl?.play();

        return () => {
          ro.disconnect();
          tl?.kill();
        };
      });
    },
    { scope: trace, dependencies: [modeKey], revertOnUpdate: true },
  );

  return (
    <>
      <Reveal
        y={36}
        stagger={0.1}
        duration={0.9}
        start="top 80%"
        className="grid items-end gap-[clamp(32px,5vw,90px)] lg:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]"
      >
        {heading}
        <div>
          {intro}
          <div
            role="group"
            aria-label="Compare architectures"
            className="inline-flex gap-1 rounded-full border-[1.5px] border-forest bg-cream p-1"
          >
            {(["reactive", "bot"] as const).map((k) => (
              <button
                key={k}
                type="button"
                aria-pressed={modeKey === k}
                onClick={() => setModeKey(k)}
                className={`rounded-full px-[18px] py-2.5 font-sans text-[15px] font-semibold leading-[normal] text-forest ${
                  k === "reactive" ? "aria-pressed:bg-forest aria-pressed:text-volt" : "aria-pressed:bg-persimmon aria-pressed:text-[#14110F]"
                }`}
              >
                {k === "reactive" ? "With Reactive" : "With a bot"}
              </button>
            ))}
          </div>
        </div>
      </Reveal>

      <div
        ref={trace}
        data-trace
        role="group"
        aria-label="Event trace of one copied trade"
        className="mt-14 overflow-hidden rounded-[28px] border-[1.5px] border-forest bg-cream"
      >
        <p className="sr-only">{mode.description}</p>

        <div className="flex items-center justify-between gap-5 border-b border-line px-[26px] py-[18px] font-mono text-[12.5px] uppercase leading-[normal] tracking-[0.08em] text-muted max-lg:flex-wrap">
          <span>Event trace · Leader buys NVDA</span>
          <span>
            Keys held by a third party: <b className={bot ? "text-persimmon" : "text-forest"}>{mode.keys}</b>
          </span>
          <span data-clock aria-hidden="true" className="text-[15px] tabular-nums tracking-[0.02em] text-forest">
            {formatClock(reduced ? mode.end : 0)}
          </span>
        </div>

        {/* Below lg the plot keeps its time axis and scrolls sideways instead of squeezing. */}
        <div data-plot-scroll aria-hidden="true" className="max-lg:overflow-x-auto">
          <div className="grid grid-cols-[220px_minmax(0,1fr)] max-lg:min-w-[640px] max-lg:grid-cols-[96px_minmax(0,1fr)]">
            <div className="border-r border-line">
              {[
                { label: "Robinhood Chain", sub: "Leader's wallet" },
                mode.lane2,
                { label: "Robinhood Chain", sub: "Follower vaults" },
              ].map((l, i) => (
                <div
                  key={i}
                  className="flex h-[92px] flex-col justify-center gap-1.5 border-b border-line px-[26px] font-mono text-[12px] uppercase leading-[normal] tracking-[0.08em] max-lg:px-3 max-lg:text-[10px]"
                >
                  {l.label}
                  <small className="text-[11px] tracking-[0.06em] text-muted max-lg:hidden">{l.sub}</small>
                </div>
              ))}
              <div style={{ height: AXIS_ROW }} />
            </div>

            <div data-area className="relative" style={{ height: PLOT_H + AXIS_ROW }}>
              <Grid />
              <svg
                viewBox="0 0 100 100"
                preserveAspectRatio="none"
                className="pointer-events-none absolute inset-x-0 top-0 w-full"
                style={{ height: PLOT_H }}
              >
                {mode.links.map((l, i) => {
                  const x1 = xPercent(l.from.t);
                  const y1 = (laneY(l.from.lane) / PLOT_H) * 100;
                  const x2 = xPercent(l.to.t);
                  const y2 = (laneY(l.to.lane) / PLOT_H) * 100;
                  const mx = (x1 + x2) / 2;
                  return (
                    <path
                      key={`${modeKey}-${i}`}
                      data-link
                      data-t={l.to.t}
                      d={`M${x1} ${y1} C ${mx} ${y1}, ${mx} ${y2}, ${x2} ${y2}`}
                      fill="none"
                      stroke={mode.linkTone === "persimmon" ? "var(--color-persimmon)" : "var(--color-forest)"}
                      strokeWidth="1.5"
                      strokeDasharray="3 4"
                      vectorEffect="non-scaling-stroke"
                      className="motion-safe:opacity-[0.15]"
                    />
                  );
                })}
              </svg>
              <div>
                {mode.events.map((e, i) => (
                  <Event key={`${modeKey}-${i}`} e={e} />
                ))}
              </div>
              <div
                data-playhead
                className="pointer-events-none absolute top-0 left-0 -ml-px w-0.5 bg-forest after:absolute after:-left-[5px] after:-top-px after:size-3 after:rounded-full after:bg-forest after:content-[''] motion-reduce:left-(--end)"
                style={{ bottom: AXIS_ROW, "--end": `${xPercent(mode.end)}%` } as CSSProperties}
              />
            </div>
          </div>
        </div>

        <div className="grid border-t-[1.5px] border-forest lg:grid-cols-3">
          {["Leader to your vault", "Who can move your funds", "Runs on"].map((label, i) => (
            <div key={label} className="border-line px-[26px] py-[22px] max-lg:border-b lg:border-r lg:last:border-r-0">
              <span className="mb-2 block font-mono text-[11.5px] uppercase leading-[normal] tracking-[0.08em] text-muted">
                {label}
              </span>
              <b
                className={`font-display text-[clamp(28px,2.6vw,40px)] font-extrabold leading-[normal] tracking-[-0.03em] tabular-nums ${
                  bot ? "text-persimmon" : ""
                }`}
              >
                {mode.results[i]}
              </b>
            </div>
          ))}
        </div>
      </div>
      <p className="m-0 mt-3 text-right font-mono text-[11px] uppercase leading-[normal] tracking-[0.08em] text-muted">
        Illustrative timing
      </p>
    </>
  );
}

/** Hairlines every 0.5s, tick labels from 0.5s to 3.0s, and the two lane dividers. */
function Grid() {
  const steps = Math.round(AXIS_SECONDS / GRID_STEP); // 7 steps: lines at 0 … 3.5s, ticks 0.5 … 3.0s
  return (
    <div className="pointer-events-none absolute inset-0">
      {Array.from({ length: steps + 1 }, (_, i) => {
        const t = i * GRID_STEP;
        return (
          <div key={t}>
            <div className="absolute top-0 w-px bg-line" style={{ left: `${xPercent(t)}%`, bottom: AXIS_ROW }} />
            {i > 0 && i < steps && (
              <span
                className="absolute bottom-2 -translate-x-1/2 font-mono text-[11px] leading-[normal] text-muted"
                style={{ left: `${xPercent(t)}%` }}
              >
                {t.toFixed(1)}s
              </span>
            )}
          </div>
        );
      })}
      {Array.from({ length: LANES - 1 }, (_, i) => (
        <div key={i} className="absolute inset-x-0 h-px bg-line" style={{ top: (i + 1) * LANE_PX }} />
      ))}
    </div>
  );
}

/**
 * One event: a dot centred on its lane line (the 16px box is offset by half its size), with
 * the label absolutely positioned above or below so it never moves the dot.
 */
function Event({ e }: { e: TraceEvent }) {
  const start = e.t === 0;
  // On narrower plots, a centred label near the end of the axis runs off the
  // right edge (below 1280px); anchor it to the right instead, mirroring the t = 0 label. Wider
  // screens keep the prototype's centred label, which fits there.
  const nearEnd = xPercent(e.t) > 85;
  return (
    <div
      data-ev
      data-t={e.t}
      className="absolute -ml-2 -mt-2 size-4 motion-safe:opacity-[0.18]"
      style={{ left: `${xPercent(e.t)}%`, top: laneY(e.lane) }}
    >
      <span className={`absolute inset-0 m-auto rounded-full ${dot[e.kind]}`} />
      {e.label && (
        <span
          data-label
          className={`absolute whitespace-nowrap rounded-[7px] border bg-paper px-2 py-1 font-mono text-[12px] leading-[normal] max-lg:text-[10px] ${
            e.up ? "bottom-[26px]" : "top-[26px]"
          } ${start ? "-left-1.5" : "left-1/2 -translate-x-1/2"} ${
            nearEnd ? "max-xl:left-auto max-xl:-right-1.5 max-xl:translate-x-0" : ""
          } ${
            e.kind === "bad" ? "border-persimmon text-persimmon-ink" : "border-forest text-forest"
          }`}
        >
          <ArrowText text={e.label} />
        </span>
      )}
    </div>
  );
}
