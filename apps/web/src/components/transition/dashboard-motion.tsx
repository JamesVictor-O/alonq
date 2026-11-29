"use client";

import { Suspense, useEffect, useLayoutEffect, type RefObject } from "react";
import { usePathname } from "next/navigation";
import { gsap } from "@/lib/gsap";
import { getLenis } from "@/components/motion/smooth-scroll";
import { isCrossing } from "./transition-provider";
import { isPlainClick, pathOf, sideOf } from "./sides";
import { parseCount } from "./count";
import { DASH } from "./timing";

/**
 * Page motion inside the dashboard, built from markers on existing elements (no per-page animation code):
 *
 *   data-anim="head"   page heading and subtitle: rise and fade in
 *   data-anim="card"   cards and panels: rise and fade in
 *   data-anim="row"    table and list rows: rise and fade in, staggered over the first 12
 *   data-anim="bar"    bar chart bars: grow from the bottom         } first visit
 *   data-anim="seg"    allocation segments: fill left to right       } of a page
 *   data-anim="line"   sparklines and line charts: draw in           } per session
 *   data-count         a number that counts up to its own rendered text }
 *
 * Content without markers just rides the out/in of <main>. Data that arrives within DASH.LATE_MS of the page
 * mounting (client fetches, streamed server components) animates when it lands; later than that, it just appears.
 */

const REDUCED = "(prefers-reduced-motion: reduce)";
const visited = new Set<string>();
/** The dashboard page last shown; null until the first one mounts (a direct load). */
let lastPage: string | null = null;

const visible = (els: Iterable<Element>) => [...els].filter((el) => el.checkVisibility()) as HTMLElement[];
const marked = (root: Element, kind: string) => visible([...(root.matches(`[data-anim="${kind}"]`) ? [root] : []), ...root.querySelectorAll(`[data-anim="${kind}"]`)]);
const counters = (root: Element) => visible([...(root.matches("[data-count]") ? [root] : []), ...root.querySelectorAll("[data-count]")]);

type Run = { ctx: gsap.Context; restore: (() => void)[]; observer?: MutationObserver; timer?: ReturnType<typeof setTimeout>; focused?: boolean };

/** Adds one count-up to tl at `at`. Steps the existing text node (React keeps ownership); restores the exact text. */
function countUp(el: HTMLElement, tl: gsap.core.Timeline, at: number, run: Run) {
  const node = el.firstChild;
  if (el.childNodes.length !== 1 || !(node instanceof Text)) return;
  const final = node.nodeValue ?? "";
  const c = parseCount(final);
  if (!c || c.value === 0) return;
  // Hold the final width while the digits climb, so nothing beside the number moves (blockified elements only).
  const display = getComputedStyle(el).display;
  const prevMin = el.style.minWidth;
  if (display !== "inline") el.style.minWidth = `${el.getBoundingClientRect().width}px`;
  let last = c.at(0);
  node.nodeValue = last;
  const o = { v: 0 };
  const done = () => {
    if (node.nodeValue === last) node.nodeValue = final; // React may have rendered a newer value meanwhile: keep it
    el.style.minWidth = prevMin;
  };
  tl.to(
    o,
    {
      v: c.value,
      duration: DASH.COUNT.duration,
      ease: DASH.COUNT.ease,
      onUpdate() {
        if (node.nodeValue !== last) return done();
        last = c.at(o.v);
        node.nodeValue = last;
      },
      onComplete: done,
    },
    at,
  );
  run.restore.push(done);
}

/** Builds the entry for everything marked under `roots`. `first`: count-ups and chart growth too. */
function enter(roots: Element[], first: boolean, run: Run): gsap.core.Timeline {
  const tl = gsap.timeline({ defaults: { ease: DASH.EASE } });
  const all = (kind: string) => [...new Set(roots.flatMap((r) => marked(r, kind)))];
  const rise = (els: HTMLElement[], p: { y: number; duration: number; stagger: number; at: number }, cap = Infinity) => {
    if (els.length) tl.from(els, { opacity: 0, y: p.y, duration: p.duration, stagger: (i) => Math.min(i, cap - 1) * p.stagger, clearProps: "opacity,transform" }, p.at);
  };
  rise(all("head"), DASH.HEAD);
  rise(all("card"), DASH.CARD);
  rise(all("row"), DASH.ROW, DASH.ROW.cap);
  if (first) {
    const bars = all("bar");
    if (bars.length) tl.from(bars, { scaleY: 0, transformOrigin: "50% 100%", duration: DASH.BAR.duration, stagger: DASH.BAR.stagger, ease: DASH.BAR.ease, clearProps: "transform" }, DASH.BAR.at);
    const segs = all("seg");
    if (segs.length) tl.from(segs, { scaleX: 0, transformOrigin: "0% 50%", duration: DASH.SEG.duration, stagger: DASH.SEG.stagger, clearProps: "transform" }, DASH.SEG.at);
    const lines = all("line");
    if (lines.length) tl.fromTo(lines, { drawSVG: "0%" }, { drawSVG: "100%", duration: DASH.LINE.duration, stagger: DASH.LINE.stagger, clearProps: "strokeDasharray,strokeDashoffset" }, DASH.LINE.at);
    for (const el of new Set(roots.flatMap(counters))) countUp(el, tl, DASH.COUNT.at, run);
  }
  return tl;
}

/** Focus the page's main heading, once per page, unless the user has already moved focus into the page. */
function focusHeading(main: HTMLElement, run?: Run) {
  if (run?.focused) return;
  const h = visible(main.querySelectorAll("h1"))[0];
  if (!h) return;
  if (run) run.focused = true;
  if (main.contains(document.activeElement) && document.activeElement !== main) return;
  if (!h.hasAttribute("tabindex")) h.setAttribute("tabindex", "-1");
  h.focus({ preventScroll: true });
}

function stop(run: Run | null) {
  if (!run) return;
  run.observer?.disconnect();
  clearTimeout(run.timer);
  run.ctx.revert(); // every from-state back to normal: nothing stays invisible or offset
  run.restore.forEach((f) => f()); // and every number back to its real text
}

function PageMotionInner({ main: mainRef }: { main: RefObject<HTMLElement | null> }) {
  const path = usePathname();

  useLayoutEffect(() => {
    const main = mainRef.current;
    if (!main || !main.checkVisibility()) return;
    gsap.killTweensOf(main);
    gsap.set(main, { clearProps: "opacity,transform" });

    const from = lastPage;
    lastPage = path;
    const first = !visited.has(path);
    visited.add(path);
    const reduced = window.matchMedia(REDUCED).matches;
    // A real page change inside the dashboard.
    const navigated = from !== null && from !== path && !isCrossing();

    if (navigated) {
      window.scrollTo(0, 0);
      getLenis()?.scrollTo(0, { immediate: true, force: true });
    }
    if (reduced) {
      if (navigated) focusHeading(main);
      return;
    }

    // A direct load or a card crossing: the page shows as it is. (No data-arrival animation either: on a direct
    // load, streamed server HTML may not be hydrated yet, and its text must stay exactly as the server sent it.)
    if (!navigated) return;

    const run: Run = { ctx: gsap.context(() => {}, main), restore: [] };
    const started = performance.now();
    run.ctx.add(() => enter([main], first, run).eventCallback("onComplete", () => focusHeading(main, run)));

    // Data landing after the page mounted (client fetches, streamed sections): animate what arrives in time, from
    // its placeholder; a heading that arrives late still gets focus.
    run.observer = new MutationObserver((records) => {
      if (performance.now() - started > DASH.LATE_MS) {
        focusHeading(main, run);
        return run.observer?.disconnect();
      }
      const added = records.flatMap((r) => [...r.addedNodes]).filter((n): n is HTMLElement => n instanceof HTMLElement && n.isConnected);
      if (added.length) run.ctx.add(() => enter(added, first, run).eventCallback("onComplete", () => focusHeading(main, run)));
    });
    run.observer.observe(main, { childList: true, subtree: true });
    run.timer = setTimeout(() => {
      run.observer?.disconnect();
      focusHeading(main, run);
    }, DASH.LATE_MS);
    return () => stop(run);
  }, [path, mainRef]);

  // Old page out: on an in-app link click, before the router swaps the page. Never delays the navigation.
  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      const main = mainRef.current;
      if (!main || !main.checkVisibility() || !isPlainClick(e) || window.matchMedia(REDUCED).matches) return;
      const a = (e.target as Element | null)?.closest?.("a[href]");
      if (!(a instanceof HTMLAnchorElement) || (a.target && a.target !== "_self") || a.hasAttribute("download") || a.origin !== location.origin) return;
      const to = pathOf(a.href);
      if (to === location.pathname || sideOf(to) !== "app" || sideOf(location.pathname) !== "app") return;
      gsap.to(main, { opacity: 0, y: -DASH.OUT_Y, duration: DASH.OUT, ease: DASH.OUT_EASE, overwrite: true });
      const at = location.pathname;
      setTimeout(() => {
        if (location.pathname === at && main.isConnected) gsap.to(main, { opacity: 1, y: 0, duration: DASH.OUT, overwrite: true, clearProps: "opacity,transform" });
      }, DASH.OUT_GIVE_UP_MS);
    };
    document.addEventListener("click", onClick, true);
    return () => document.removeEventListener("click", onClick, true);
  }, [mainRef]);

  return null;
}

/** Mounted once by the dashboard shell, next to its <main>. */
export function PageMotion({ main }: { main: RefObject<HTMLElement | null> }) {
  return (
    <Suspense fallback={null}>
      <PageMotionInner main={main} />
    </Suspense>
  );
}

/** The sidebar highlight's last position, shared by every sidebar instance (the shell remounts between layouts). */
let highlightTop: number | null = null;

/**
 * Moves the sidebar's single highlight behind the active item: slides on navigation (including back/forward),
 * placed directly on a first load, jumps under reduced motion.
 */
export function placeHighlight(nav: HTMLElement | null, highlight: HTMLElement | null) {
  if (!nav || !highlight || !nav.checkVisibility()) return;
  const active = nav.querySelector<HTMLElement>('[aria-current="page"]');
  if (!active) {
    gsap.set(highlight, { autoAlpha: 0 });
    return;
  }
  const top = active.offsetTop;
  // Mid-slide in this sidebar: carry on from where it is. A freshly mounted sidebar: from where the last one was.
  const from = highlight.dataset.placed ? Number(gsap.getProperty(highlight, "y")) : highlightTop;
  highlight.dataset.placed = "";
  highlightTop = top;
  if (from === null || from === top || window.matchMedia(REDUCED).matches) {
    gsap.killTweensOf(highlight);
    gsap.set(highlight, { y: top, autoAlpha: 1 });
    return;
  }
  gsap.set(highlight, { autoAlpha: 1 });
  gsap.fromTo(highlight, { y: from }, { y: top, duration: DASH.HIGHLIGHT.duration, ease: DASH.HIGHLIGHT.ease, overwrite: true });
}
