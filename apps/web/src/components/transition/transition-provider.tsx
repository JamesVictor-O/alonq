"use client";

import { createContext, Suspense, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, type ReactNode } from "react";
import { usePathname, useRouter } from "next/navigation";
import { gsap, ScrollTrigger } from "@/lib/gsap";
import { getLenis } from "@/components/motion/smooth-scroll";
import { Mark } from "@/components/brand/logo";
import { crossing, sideOf, type Direction, type Side } from "./sides";
import { snapshot } from "./snapshot";
import { LABELS, T } from "./timing";

type Api = {
  /** Navigate; crossing between the site and the app plays the page transition. Ignored while one is running. */
  push: (href: string) => void;
  prefetch: (href: string) => void;
  /** Called by <TransitionReady> once a layout on the new side has mounted and painted. */
  ready: () => void;
};

const Ctx = createContext<Api | null>(null);

/** True while a site ↔ app card transition is playing; the dashboard's own page motion stays out of its way. */
let crossingNow = false;
export const isCrossing = () => crossingNow;
const REDUCED = "(prefers-reduced-motion: reduce)";

/**
 * The first visible match. Next keeps recently visited routes mounted but hidden (React Activity, display: none),
 * so the old side's <main> and <h1> are still in the DOM after a crossing.
 */
const shown = (root: HTMLElement, selector: string) =>
  [...root.querySelectorAll<HTMLElement>(selector)].find((el) => el.checkVisibility()) ?? null;
const frame = () => new Promise<void>((r) => requestAnimationFrame(() => r()));
const after = (seconds: number) => new Promise<void>((r) => gsap.delayedCall(seconds, r));

/**
 * Owns the site ↔ app page transition: the persistent forest stage, the GSAP timelines, and the quick fade
 * between dashboard pages. Lives in the root layout, so it survives every route change. Timings: ./timing.ts.
 */
export function TransitionProvider({ children }: { children: ReactNode }) {
  const router = useRouter();
  const layer = useRef<HTMLDivElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const label = useRef<HTMLParagraphElement>(null);
  const running = useRef(false);
  const lastPath = useRef<string | null>(null);
  const waiter = useRef<{ side: Side; resolve: () => void } | null>(null);

  const ready = useCallback(() => {
    const w = waiter.current;
    if (w && sideOf(window.location.pathname) === w.side) {
      waiter.current = null;
      w.resolve();
    }
  }, []);

  /** Resolves when the new side's layout reports ready, or after the timeout: never leave the user stuck. */
  const waitReady = useCallback((side: Side) => {
    return new Promise<void>((resolve) => {
      const timer = setTimeout(() => {
        if (waiter.current?.resolve === done) waiter.current = null;
        resolve();
      }, T.READY_TIMEOUT_MS);
      function done() {
        clearTimeout(timer);
        resolve();
      }
      waiter.current = { side, resolve: done };
    });
  }, []);

  const run = useCallback(
    async (dir: Direction, go: () => void) => {
      const page = layer.current;
      const st = stage.current;
      if (!page || !st) return go();
      running.current = true;
      crossingNow = true;
      st.setAttribute("aria-busy", "true");
      if (label.current) label.current.textContent = LABELS[dir];
      const arrived = waitReady(dir === "up" ? "app" : "site");
      const lenis = getLenis();
      const html = document.documentElement;

      // Freeze: copy the page as it is, hide the real one, then stop everything that scrolls.
      const reduced = window.matchMedia(REDUCED).matches;
      const bg = getComputedStyle(document.body).backgroundColor;
      const ghost = reduced ? null : snapshot(page, bg);
      if (ghost) document.body.append(ghost);
      gsap.set(page, reduced ? { opacity: 0 } : { visibility: "hidden" });
      const paused = ScrollTrigger.getAll();
      paused.forEach((t) => t.disable(false));
      lenis?.stop();
      html.style.overflow = "hidden";
      window.scrollTo(0, 0);

      if (reduced) {
        go();
        await arrived;
        await frame();
        await gsap.fromTo(page, { opacity: 0 }, { opacity: 1, duration: T.REDUCED_FADE, ease: "none" });
      } else {
        const items = st.querySelectorAll("[data-stage-item]");
        const parts = st.querySelectorAll("[data-part]");
        const sign = dir === "up" ? -1 : 1;
        gsap.set(st, { visibility: "visible" });
        const loop = gsap.timeline({ repeat: -1 });
        loop
          .to(parts[1], { rotation: 360, svgOrigin: "60 59", duration: T.LOADER_LAP, ease: "power2.inOut" }, 0)
          .to(parts[0], { rotation: 360, svgOrigin: "60 59", duration: T.LOADER_LAP, ease: "power2.inOut" }, T.LOADER_LAG);

        // Out half: shrink to a card, slide away.
        gsap
          .timeline()
          .to(ghost, { scale: T.CARD_SCALE, borderRadius: T.CARD_RADIUS, duration: T.SHRINK, ease: T.EASE }, 0)
          .to(items, { opacity: 1, duration: T.STAGE_FADE, ease: "none" }, T.STAGE_IN_AT)
          .to(ghost, { yPercent: sign * T.TRAVEL, duration: T.SLIDE, ease: T.EASE }, T.SLIDE_OUT_AT)
          .eventCallback("onComplete", () => ghost?.remove());

        go();
        await Promise.all([arrived, after(T.SLIDE_OUT_AT + T.IN_AFTER_OUT)]);

        // In half: the new page enters as a card from the other side, then fills the screen.
        window.scrollTo(0, 0);
        gsap.set(page, {
          position: "fixed",
          inset: 0,
          overflow: "hidden",
          zIndex: 1002,
          background: bg,
          transformOrigin: "50% 50%",
          scale: T.CARD_SCALE,
          borderRadius: T.CARD_RADIUS,
          yPercent: -sign * T.TRAVEL,
          visibility: "visible",
        });
        await gsap
          .timeline()
          .to(page, { yPercent: 0, duration: T.SLIDE, ease: T.EASE }, 0)
          .to(items, { opacity: 0, duration: T.STAGE_FADE, ease: "none" }, T.SLIDE - T.STAGE_OUT_BEFORE_END)
          .to(page, { scale: 1, borderRadius: 0, duration: T.EXPAND, ease: T.EASE }, T.SLIDE);

        ghost?.remove();
        loop.kill();
        gsap.set(parts, { clearProps: "transform" });
        gsap.set(st, { visibility: "hidden" });
      }

      // Back to normal: the page in the flow at the top, scrolling and ScrollTrigger on again.
      gsap.set(page, { clearProps: "all" });
      html.style.overflow = "";
      window.scrollTo(0, 0);
      lenis?.scrollTo(0, { immediate: true, force: true });
      lenis?.start();
      const alive = new Set(ScrollTrigger.getAll());
      paused.forEach((t) => alive.has(t) && t.enable(false));
      ScrollTrigger.refresh();

      const heading = shown(page, "main h1") ?? shown(page, "h1") ?? shown(page, "main");
      if (heading) {
        if (heading.tabIndex < 0 && !heading.hasAttribute("tabindex")) heading.setAttribute("tabindex", "-1");
        heading.focus({ preventScroll: true });
      }
      st.setAttribute("aria-busy", "false");
      running.current = false;
      crossingNow = false;
    },
    [waitReady],
  );

  const push = useCallback(
    (href: string) => {
      if (running.current) return;
      const dir = crossing(window.location.pathname, href);
      if (!dir) return router.push(href);
      void run(dir, () => router.push(href, { scroll: false }));
    },
    [router, run],
  );

  const prefetch = useCallback((href: string) => router.prefetch(href), [router]);

  // Back/forward across the boundary. Listeners fire before React renders the new route, so the old page is
  // still on screen to copy.
  useEffect(() => {
    const onPop = () => {
      const from = lastPath.current;
      if (running.current || !from) return;
      const dir = crossing(from, window.location.pathname);
      if (dir) void run(dir, () => {});
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, [run]);

  // Page changes inside the dashboard are animated by the dashboard itself (dashboard-motion.tsx).
  const onPath = useCallback((path: string) => {
    lastPath.current = path;
  }, []);

  const api = useMemo<Api>(() => ({ push, prefetch, ready }), [push, prefetch, ready]);

  return (
    <Ctx.Provider value={api}>
      <Suspense fallback={null}>
        <PathWatcher onChange={onPath} />
      </Suspense>
      <div ref={layer} data-transition-page="">
        {children}
      </div>
      <div
        ref={stage}
        role="status"
        aria-live="polite"
        aria-busy="false"
        data-transition-stage=""
        className="pointer-events-none fixed inset-0 z-[1000] grid place-items-center overflow-hidden bg-forest"
        style={{ visibility: "hidden" }}
      >
        <div className="flex flex-col items-center gap-7">
          <span data-stage-item="" style={{ opacity: 0 }}>
            <Mark leader="var(--color-volt)" follower="var(--color-lilac)" className="h-16 w-auto" />
          </span>
          <p ref={label} data-stage-item="" className="m-0 font-mono text-[12px] uppercase tracking-[0.16em] text-cream" style={{ opacity: 0 }}>
            {LABELS.up}
          </p>
        </div>
        <Crosshair className="left-4 sm:left-8" />
        <Crosshair className="right-4 sm:right-8" />
      </div>
    </Ctx.Provider>
  );
}

function Crosshair({ className }: { className: string }) {
  return (
    <svg data-stage-item="" aria-hidden="true" viewBox="0 0 16 16" className={`absolute top-1/2 size-4 -translate-y-1/2 ${className}`} style={{ opacity: 0 }}>
      <path d="M8 0v16M0 8h16" stroke="var(--color-lilac)" strokeWidth="1.5" />
    </svg>
  );
}

/** The pathname is request-time data on dynamic routes, so it's read under its own Suspense boundary. */
function PathWatcher({ onChange }: { onChange: (path: string) => void }) {
  const path = usePathname();
  useLayoutEffect(() => onChange(path), [path, onChange]);
  return null;
}

/** Use for site ↔ app crossings ("Launch app", the dashboard logo). Falls back to the plain router. */
export function useTransitionRouter(): Pick<Api, "push" | "prefetch"> {
  const api = useContext(Ctx);
  const router = useRouter();
  return api ?? { push: (href) => router.push(href), prefetch: (href) => router.prefetch(href) };
}

/** Rendered by each side's layout: tells a running transition that the new route has mounted and painted. */
export function TransitionReady() {
  const api = useContext(Ctx);
  useEffect(() => {
    let id = requestAnimationFrame(() => (id = requestAnimationFrame(() => api?.ready())));
    return () => cancelAnimationFrame(id);
  }, [api]);
  return null;
}
