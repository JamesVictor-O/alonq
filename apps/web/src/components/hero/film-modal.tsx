"use client";

import { useEffect, useEffectEvent, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { getLenis } from "@/components/motion/smooth-scroll";
import { primaryPill } from "@/components/site/nav";

const FOCUSABLE = 'a[href], button:not([disabled]), video[controls], [tabindex]:not([tabindex="-1"])';

/**
 * "Watch the film" plus its overlay. The overlay is portalled to <body>; while it's open the
 * page behind is inert, scroll is locked (Lenis paused), Tab stays inside, and focus returns
 * to the trigger on close. Closes on the button, Esc or a click on the overlay itself.
 */
export function FilmButton() {
  const trigger = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);

  return (
    <>
      <button
        ref={trigger}
        type="button"
        onClick={() => setOpen(true)}
        aria-haspopup="dialog"
        className="inline-flex items-center gap-[10px] text-[15px] font-semibold text-forest"
      >
        <i
          aria-hidden="true"
          className="inline-flex size-[30px] items-center justify-center rounded-full border-[1.5px] border-forest"
        >
          <svg width="10" height="12" viewBox="0 0 10 12">
            <path d="M1 1 L9 6 L1 11 Z" fill="var(--color-forest)" />
          </svg>
        </i>
        Watch the film
      </button>
      {open && (
        <FilmOverlay
          onClose={() => {
            setOpen(false);
            trigger.current?.focus();
          }}
        />
      )}
    </>
  );
}

function FilmOverlay({ onClose }: { onClose: () => void }) {
  const overlay = useRef<HTMLDivElement>(null);
  const close = useRef<HTMLButtonElement>(null);
  const [missing, setMissing] = useState(false);
  const requestClose = useEffectEvent(onClose);

  useEffect(() => {
    const html = document.documentElement;
    const main = document.querySelector("main");
    const scrollbar = window.innerWidth - html.clientWidth;
    const prev = { overflow: html.style.overflow, paddingRight: html.style.paddingRight };

    getLenis()?.stop();
    html.style.overflow = "hidden";
    if (scrollbar) html.style.paddingRight = `${scrollbar}px`;
    main?.setAttribute("inert", "");
    close.current?.focus();

    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        requestClose();
        return;
      }
      if (e.key !== "Tab") return;
      const items = Array.from(overlay.current!.querySelectorAll<HTMLElement>(FOCUSABLE));
      const first = items[0];
      const last = items[items.length - 1];
      if (!overlay.current!.contains(document.activeElement)) {
        e.preventDefault();
        first?.focus();
      } else if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", onKey);

    return () => {
      document.removeEventListener("keydown", onKey);
      main?.removeAttribute("inert");
      html.style.overflow = prev.overflow;
      html.style.paddingRight = prev.paddingRight;
      getLenis()?.start();
    };
  }, []);

  return createPortal(
    <div
      ref={overlay}
      role="dialog"
      aria-modal="true"
      aria-label="ALONQ film"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-50 flex items-center justify-center bg-forest/94"
    >
      <button ref={close} type="button" onClick={onClose} className={`${primaryPill} absolute right-6 top-6`}>
        Close
      </button>
      <div className="flex aspect-video w-[min(980px,90vw)] items-center justify-center overflow-hidden rounded-[28px] border-[1.5px] border-lilac bg-forest text-center font-mono text-[13px] uppercase tracking-[0.08em] text-cream">
        {missing ? (
          <p className="p-6">The film is coming soon</p>
        ) : (
          <video
            src="/media/alonq-story.mp4"
            className="h-full w-full"
            controls
            autoPlay
            muted
            playsInline
            onError={() => setMissing(true)}
          />
        )}
      </div>
    </div>,
    document.body,
  );
}
