"use client";

import { useRef, type MouseEvent, type ReactNode } from "react";
import { gsap, useGSAP, SplitText, motionOK } from "@/lib/gsap";
import { LAUNCH_HREF, PillArrow, primaryPill } from "@/components/site/nav";
import { LaunchButton } from "@/components/launch-button";
import { Headline } from "./headline";
import { Tapes, type TapesHandle } from "./tapes";
import { FilmButton } from "./film-modal";
import { Magnetic } from "./magnetic";
import { useFollow, restOf } from "./use-follow";
import { useTradeLoop } from "./use-trade-loop";

/**
 * Landing hero, ported from docs/prototypes/hero.html. The nav comes in as a slot so it stays
 * a server component.
 *
 * Everything with data-intro starts at opacity 0 when motion is allowed (globals.css), so
 * the first paint never flashes the end state; the intro reveals it.
 */
export function Hero({ nav }: { nav: ReactNode }) {
  const scope = useRef<HTMLElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const o = useRef<HTMLSpanElement>(null);
  const coin = useRef<HTMLSpanElement>(null);
  const ring = useRef<HTMLSpanElement>(null);
  const hint = useRef<HTMLSpanElement>(null);
  const tapes = useRef<TapesHandle>(null);

  const follow = useFollow({ scope, o, coin, ring, hint });
  const loop = useTradeLoop({ scope, o, coin, ring, tapes, follow });

  useGSAP(
    () => {
      const mm = gsap.matchMedia();
      mm.add(motionOK, (ctx) => {
        const q = gsap.utils.selector(scope);
        const oEl = o.current!;
        const coinEl = coin.current!;
        const ringEl = ring.current!;
        const hintEl = hint.current!;

        const setRest = () => {
          const rest = restOf(oEl.offsetWidth);
          gsap.set(ringEl, { x: rest.x, y: rest.y });
        };
        // The hint sits 30px above the coin's top-left corner.
        const placeHint = () => {
          const r = oEl.getBoundingClientRect();
          const st = stage.current!.getBoundingClientRect();
          gsap.set(hintEl, { x: r.left - st.left, y: r.top - st.top - 30 });
        };

        let cancelled = false;
        // Split once the brand fonts are in, so the characters are measured on real glyphs.
        document.fonts.ready.then(() => {
          if (cancelled) return;
          ctx.add(() => {
            setRest();
            placeHint();
            const h1 = q("h1")[0];
            const split1 = SplitText.create(q("[data-word='1']"), { type: "chars" });
            const split2 = SplitText.create(q("[data-word='2']"), { type: "chars" });
            // The character that holds the coin stays put; only real letters rise.
            const chars2 = split2.chars.filter((c) => !c.contains(oEl));
            gsap.set(h1, { opacity: 1 });

            // No split.revert() at the end: it would rebuild the nodes the coin and ring live in.
            gsap
              .timeline({ defaults: { ease: "alonq" } })
              .fromTo(q("[data-intro=nav]"), { y: -14, opacity: 0 }, { y: 0, opacity: 1, stagger: 0.06, duration: 0.6 })
              .fromTo(q("[data-intro=eyebrow]"), { opacity: 0, y: 8 }, { opacity: 1, y: 0, stagger: 0.08, duration: 0.5 }, 0.1)
              .fromTo(split1.chars, { yPercent: 105 }, { yPercent: 0, stagger: 0.035, duration: 0.9 }, 0.15)
              .fromTo(chars2, { yPercent: 105 }, { yPercent: 0, stagger: 0.035, duration: 0.9 }, 0.3)
              .fromTo(coinEl, { scale: 0 }, { scale: 1, duration: 0.7, ease: "back.out(2.2)" }, 0.75)
              .fromTo(
                ringEl,
                { x: -oEl.offsetWidth * 1.6, opacity: 0 },
                { x: restOf(oEl.offsetWidth).x, opacity: 1, duration: 1.1, ease: "power3.out" },
                1.05,
              )
              .fromTo(q("[data-intro=side]"), { y: 22, opacity: 0 }, { y: 0, opacity: 1, stagger: 0.08, duration: 0.7 }, 0.7)
              .fromTo(q("[data-intro=tapes]"), { yPercent: 100, opacity: 1 }, { yPercent: 0, duration: 0.8 }, 0.9)
              .add(() => {
                h1.removeAttribute("data-masking");
                setRest();
                placeHint();
              }, 1.75)
              .add(() => {
                if (!follow.current.active) gsap.fromTo(hintEl, { opacity: 0 }, { opacity: 1, duration: 0.6 });
              }, 1.8)
              .add(() => {
                loop.current.trade();
                loop.current.startAutoplay();
              }, 1.9);
          });
        });

        const onResize = () => {
          setRest();
          placeHint();
        };
        window.addEventListener("resize", onResize);

        return () => {
          cancelled = true;
          window.removeEventListener("resize", onResize);
        };
      });
    },
    { scope },
  );

  // Clicking or tapping anywhere in the hero (except links and buttons) runs a trade.
  const onClick = (e: MouseEvent<HTMLElement>) => {
    if ((e.target as Element).closest("a, button")) return;
    loop.current.trade();
  };

  return (
    <section
      ref={scope}
      onClick={onClick}
      className="relative grid min-h-[100svh] cursor-default grid-rows-[auto_1fr_auto] overflow-hidden bg-cream px-[clamp(20px,3.2vw,48px)]"
    >
      <noscript>
        <style>{`[data-intro]{opacity:1!important}`}</style>
      </noscript>

      {nav}

      <div ref={stage} className="relative grid items-end gap-7 pb-[5vh] lg:grid-cols-[minmax(0,1fr)_360px] lg:gap-10">
        <div className="absolute left-0 top-[2vh] flex gap-[18px] font-mono text-[12.5px] uppercase tracking-[0.09em] text-muted">
          <span data-intro="eyebrow">Copy trading for tokenized stocks</span>
          <span
            data-intro="eyebrow"
            className="hidden before:mr-[18px] before:inline-block before:h-px before:w-[22px] before:bg-muted before:align-middle before:content-[''] lg:inline"
          >
            Robinhood Chain &times; Reactive Network
          </span>
        </div>

        <Headline oRef={o} coinRef={coin} ringRef={ring} />

        <div className="relative z-[3] flex flex-col justify-between self-stretch pb-[1.6vh] pt-[calc(8vh+0.2em)]">
          <p data-intro="side" className="m-0 max-w-[32ch] text-[18px] leading-[1.55] text-body">
            Follow a trader on Robinhood Chain.{" "}
            <strong className="font-semibold text-forest">
              Your own vault copies their Stock Token trades about a second later
            </strong>
            , checked against the real stock price. Your keys never move.
          </p>
          <div data-intro="side" className="flex flex-wrap items-center gap-[22px]">
            <Magnetic>
              <LaunchButton href={LAUNCH_HREF} className={primaryPill}>
                Start following <PillArrow />
              </LaunchButton>
            </Magnetic>
            <FilmButton />
          </div>
        </div>

        {/* Pointer-only instruction: hidden on touch and when motion is reduced (no follow there). */}
        <span
          ref={hint}
          aria-hidden="true"
          className="pointer-events-none absolute left-0 top-0 z-[3] whitespace-nowrap font-mono text-[11.5px] uppercase tracking-[0.08em] text-muted opacity-0 motion-reduce:hidden pointer-coarse:hidden"
        >
          Move your cursor. It follows you.
        </span>
      </div>

      <Tapes ref={tapes} />
    </section>
  );
}
