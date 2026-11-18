/**
 * Renders text containing "→" with the arrow in the system face. The self-hosted brand
 * fonts' latin subsets have no U+2192, and next/font's metric fallback draws a wide one;
 * the prototypes fall back to the system face, so this matches them.
 */
export function ArrowText({ text, mono = true }: { text: string; mono?: boolean }) {
  const parts = text.split("→");
  if (parts.length === 1) return text;
  return parts.map((part, i) => (
    <span key={i}>
      {part}
      {i < parts.length - 1 && (
        <span className={mono ? "font-[ui-monospace,monospace]" : "font-[system-ui]"}>→</span>
      )}
    </span>
  ));
}
