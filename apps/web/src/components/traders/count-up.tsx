/**
 * A number the dashboard's page motion counts up (data-count; transition/dashboard-motion.tsx): on the first visit
 * of a page per session, or when its data lands. The final value is what renders, so it's right without
 * JavaScript, under reduced motion and on later visits.
 */
export function CountUp({ value, decimals = 0, prefix = "", suffix = "", signed = false, className }: { value: number; decimals?: number; prefix?: string; suffix?: string; signed?: boolean; className?: string }) {
  const abs = Math.abs(value).toFixed(decimals);
  const sign = Number(abs) === 0 ? "" : value > 0 ? (signed ? "+" : "") : "−";
  const grouped = Number(abs).toLocaleString("en-US", { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
  return (
    <span data-count="" className={className}>
      {`${sign}${prefix}${prefix ? grouped : abs}${suffix}`}
    </span>
  );
}
