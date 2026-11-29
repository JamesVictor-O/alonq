"use client";

import Link from "next/link";
import type { ComponentProps } from "react";
import { isPlainClick } from "./sides";
import { useTransitionRouter } from "./transition-provider";

/**
 * A <Link> for site ↔ app crossings: prefetches on hover or focus, plays the page transition on a plain
 * click, and leaves new-tab and modified clicks to the browser. Same-side links should stay plain <Link>.
 */
export function TransitionLink({ href, onClick, onMouseEnter, onFocus, target, ...rest }: Omit<ComponentProps<typeof Link>, "href"> & { href: string }) {
  const t = useTransitionRouter();
  return (
    <Link
      {...rest}
      href={href}
      target={target}
      onMouseEnter={(e) => {
        onMouseEnter?.(e);
        t.prefetch(href);
      }}
      onFocus={(e) => {
        onFocus?.(e);
        t.prefetch(href);
      }}
      onClick={(e) => {
        onClick?.(e);
        if (!isPlainClick(e, target)) return;
        e.preventDefault();
        t.push(href);
      }}
    />
  );
}
