/**
 * A frozen copy of the page as it looks right now, in a fixed viewport-sized card, so the old page can keep
 * animating after the router has swapped the real one out.
 *
 * - The copy sits at top −scrollY inside the card, so nothing moves.
 * - The card has a transform, so it's the containing block for position: fixed: pinned ScrollTrigger sections
 *   (fixed while pinned) and the app's fixed sidebar land where they are on screen.
 * - Sticky headers can't stick in a box that doesn't scroll, so they become position: relative at their
 *   current offset.
 * - Canvas pixels aren't cloned; they're copied across.
 * - It's inert and hidden from assistive tech, and without ids or form names, so it can't clash with the
 *   live page.
 */
export function snapshot(layer: HTMLElement, background: string): HTMLElement {
  const scrollY = window.scrollY;
  const clone = layer.cloneNode(true) as HTMLElement;
  clone.removeAttribute("data-transition-page");

  const src = [layer, ...layer.querySelectorAll("*")];
  const dst = [clone, ...clone.querySelectorAll("*")];
  const index = new Map(src.map((el, i) => [el, i]));

  // Sticky elements: their current offset from where they'd sit without sticking.
  for (const el of layer.querySelectorAll<HTMLElement>(".sticky, [style*='sticky']")) {
    if (getComputedStyle(el).position !== "sticky") continue;
    const stuck = el.getBoundingClientRect().top;
    const prev = el.style.position;
    el.style.position = "relative";
    const natural = el.getBoundingClientRect().top - (parseFloat(getComputedStyle(el).top) || 0);
    el.style.position = prev;
    const copy = dst[index.get(el)!] as HTMLElement;
    copy.style.position = "relative";
    copy.style.top = `${stuck - natural}px`;
  }

  for (const el of layer.querySelectorAll("canvas")) {
    const copy = dst[index.get(el)!] as HTMLCanvasElement;
    try {
      copy.getContext("2d")?.drawImage(el, 0, 0);
    } catch {
      // A tainted or WebGL canvas: leave the copy blank.
    }
  }

  // Routes Next keeps mounted but hidden (React Activity) are never on screen: don't copy them along.
  for (const el of dst) if (el instanceof HTMLElement && el.style.display === "none" && el !== clone) el.remove();

  for (const el of clone.querySelectorAll("*")) {
    el.removeAttribute("id");
    if (el instanceof HTMLInputElement || el instanceof HTMLSelectElement || el instanceof HTMLTextAreaElement) el.removeAttribute("name");
  }

  const card = document.createElement("div");
  card.setAttribute("aria-hidden", "true");
  card.inert = true;
  card.dataset.transitionGhost = "";
  Object.assign(card.style, {
    position: "fixed",
    inset: "0",
    overflow: "hidden",
    zIndex: "1001",
    background,
    transform: "translateZ(0)",
    transformOrigin: "50% 50%",
    pointerEvents: "none",
    willChange: "transform",
  } satisfies Partial<CSSStyleDeclaration>);

  const inner = document.createElement("div");
  Object.assign(inner.style, { position: "absolute", left: "0", top: `${-scrollY}px`, width: `${layer.offsetWidth}px` });
  inner.append(clone);
  card.append(inner);
  return card;
}
