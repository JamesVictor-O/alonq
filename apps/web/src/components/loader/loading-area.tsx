"use client";

import { useEffect, useRef, useState } from "react";
import { ShapeLoader } from "./shape-loader";

/**
 * Whether to show a loader for `loading`: only once it has lasted `delay` ms (so a fast load shows nothing), and
 * then for at least `min` ms (so it never flickers). For client components; a Suspense fallback uses LoaderFallback.
 */
export function useShowLoader(loading: boolean, delay = 150, min = 400): boolean {
  const [show, setShow] = useState(false);
  const shownAt = useRef(0);

  useEffect(() => {
    if (loading && !show) {
      const t = window.setTimeout(() => {
        shownAt.current = performance.now();
        setShow(true);
      }, delay);
      return () => window.clearTimeout(t);
    }
    if (!loading && show) {
      const left = Math.max(0, min - (performance.now() - shownAt.current));
      const t = window.setTimeout(() => setShow(false), left);
      return () => window.clearTimeout(t);
    }
  }, [loading, show, delay, min]);

  return show;
}

/**
 * A data area that waits: while `loading` (and for the loader's minimum time after), it keeps `minHeight` so the
 * layout doesn't jump, with the loader centred in it after 150ms; then it renders `children`.
 */
export function LoadingArea({
  loading,
  label,
  minHeight = 240,
  className = "",
  children,
}: {
  loading: boolean;
  label: string;
  minHeight?: number;
  className?: string;
  children: React.ReactNode;
}) {
  const show = useShowLoader(loading);
  if (!loading && !show) return <>{children}</>;
  return (
    <div aria-busy="true" style={{ minHeight }} className={`grid place-items-center ${className}`}>
      {show && <ShapeLoader label={label} />}
    </div>
  );
}
