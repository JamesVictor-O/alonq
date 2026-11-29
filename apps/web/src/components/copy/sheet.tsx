"use client";

import { useEffect, useRef, type ReactNode } from "react";
import { gsap } from "@/lib/gsap";
import { getLenis } from "@/components/motion/smooth-scroll";
import { twMerge } from "tailwind-merge";

const reduced = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/**
 * A modal on the native <dialog> (showModal): the page behind is inert, so focus stays inside, and Esc or a
 * click on the backdrop asks the owner to close (`onRequestClose`), which can say no (unsaved values).
 * "side": a 520px panel from the right over the page on wide screens, a full-screen sheet on small ones.
 * "center": a compact confirm dialog.
 */
export function Sheet({
  open,
  onRequestClose,
  labelledBy,
  variant = "side",
  children,
}: {
  open: boolean;
  onRequestClose: () => void;
  labelledBy: string;
  variant?: "side" | "center";
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const request = useRef(onRequestClose);
  useEffect(() => {
    request.current = onRequestClose;
  });

  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) {
      d.showModal();
      getLenis()?.stop(); // the page behind stays put while the sheet is open
      if (!reduced()) {
        const wide = window.matchMedia("(min-width: 768px)").matches;
        gsap.fromTo(
          d,
          variant === "side" && wide ? { xPercent: 100 } : { y: 24, autoAlpha: 0 },
          { xPercent: 0, y: 0, autoAlpha: 1, duration: 0.45, ease: "power3.out", clearProps: "transform" },
        );
      }
    } else if (!open && d.open) {
      getLenis()?.start();
      if (reduced()) d.close();
      else
        gsap.to(d, {
          ...(variant === "side" && window.matchMedia("(min-width: 768px)").matches ? { xPercent: 100 } : { y: 16, autoAlpha: 0 }),
          duration: 0.25,
          ease: "power2.in",
          onComplete: () => {
            d.close();
            gsap.set(d, { clearProps: "all" });
          },
        });
    }
  }, [open, variant]);

  // Closing the dialog some other way (unmount, navigation) leaves no modal behind.
  useEffect(
    () => () => {
      ref.current?.close();
      getLenis()?.start();
    },
    [],
  );

  return (
    <dialog
      ref={ref}
      aria-labelledby={labelledBy}
      // Lenis smooth-scrolls the page by taking over wheel events; inside a sheet they must stay native, or the
      // sheet's own scroll area only moves with the keyboard.
      data-lenis-prevent
      onCancel={(e) => {
        e.preventDefault(); // Esc: let the owner decide
        request.current();
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) request.current(); // the backdrop
      }}
      className={twMerge(
        "overflow-hidden bg-card p-0 text-forest backdrop:bg-forest/45",
        variant === "side"
          ? "m-0 h-dvh max-h-none w-full max-w-none md:ml-auto md:max-w-[520px] md:border-l-2 md:border-forest"
          : "m-auto w-[calc(100%-32px)] max-w-[460px] rounded-[24px] border-2 border-forest",
      )}
    >
      {/* Always rendered, so the content stays during the closing animation; owners key it to reset. */}
      {children}
    </dialog>
  );
}
