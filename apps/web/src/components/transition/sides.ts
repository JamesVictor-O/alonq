/** Which half of the product a path belongs to: the marketing site or the app (dashboard frame). */
export type Side = "site" | "app";
export type Direction = "up" | "down";

const APP_PREFIXES = ["/app", "/traders", "/activity", "/stocks", "/vaults"];

/** The pathname of an href, without query or hash ("/traders?x#y" → "/traders"). */
export function pathOf(href: string): string {
  const base = typeof window === "undefined" ? "http://localhost" : window.location.origin;
  try {
    return new URL(href, base).pathname;
  } catch {
    return href.split(/[?#]/)[0] || "/";
  }
}

export function sideOf(path: string): Side {
  const p = pathOf(path);
  return APP_PREFIXES.some((pre) => p === pre || p.startsWith(`${pre}/`)) ? "app" : "site";
}

/** "up" going into the app, "down" back to the site, null when both paths are on the same side. */
export function crossing(from: string, to: string): Direction | null {
  const a = sideOf(from);
  const b = sideOf(to);
  if (a === b) return null;
  return b === "app" ? "up" : "down";
}

/** A click the browser should handle itself: new tab or window, download, another target. */
export function isPlainClick(e: { button: number; metaKey: boolean; ctrlKey: boolean; shiftKey: boolean; altKey: boolean; defaultPrevented: boolean }, target?: string | null): boolean {
  return !e.defaultPrevented && e.button === 0 && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey && (!target || target === "_self");
}
