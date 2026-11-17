import type { SVGProps } from "react";

type MarkProps = SVGProps<SVGSVGElement> & {
  /** The leader coin (solid). */
  leader?: string;
  /** The follower ring (open). */
  follower?: string;
};

/**
 * The ALONQ mark, "Trail": the solid coin is the trader, the open ring is you,
 * a step behind. Parts carry data-part attributes so GSAP can target them.
 */
export function Mark({ leader = "var(--color-forest)", follower = "var(--color-plum)", ...props }: MarkProps) {
  return (
    <svg viewBox="14 14 92 92" role="img" aria-label="ALONQ" {...props}>
      <circle data-part="follower" cx="74" cy="72" r="28" fill="none" stroke={follower} strokeWidth="7" />
      <circle data-part="leader" cx="46" cy="46" r="28" fill={leader} />
    </svg>
  );
}

/** The "alonq" wordmark as outlined paths (Bricolage Grotesque ExtraBold). */
export function Wordmark({ color = "currentColor", ...props }: SVGProps<SVGSVGElement> & { color?: string }) {
  return (
    <svg viewBox="0 0 532 240" role="img" aria-label="alonq" {...props}>
      <path transform="translate(4 175)" d="M37.2 2.8Q28.4 2.8 21.6 -0.7Q14.8 -4.2 11 -10.9Q7.2 -17.6 7.2 -27.2Q7.2 -36.2 10.7 -42.1Q14.2 -48 20.9 -51.5Q27.6 -55 37 -57.3Q46.4 -59.6 58.4 -61.4Q64.2 -62.4 68.1 -63.3Q72 -64.2 74 -66.2Q76 -68.2 76 -72Q76 -77 72.4 -80.6Q68.8 -84.2 60.8 -84.2Q55.2 -84.2 50.7 -82.2Q46.2 -80.2 43 -76.4Q39.8 -72.6 38.2 -67.2L9.8 -75.6Q12.4 -84 17.1 -90.2Q21.8 -96.4 28.4 -100.5Q35 -104.6 43.5 -106.5Q52 -108.4 61.6 -108.4Q77.6 -108.4 87.7 -103.3Q97.8 -98.2 102.7 -87.5Q107.6 -76.8 107.6 -60V-43.8Q107.6 -36.6 107.9 -29.3Q108.2 -22 108.7 -14.7Q109.2 -7.4 110 0H81.6Q80.8 -4.6 80 -11.1Q79.2 -17.6 78.8 -24.4H75Q72.2 -16.8 66.9 -10.5Q61.6 -4.2 54.1 -0.7Q46.6 2.8 37.2 2.8ZM51.8 -20Q55.4 -20 59.1 -21.3Q62.8 -22.6 66.2 -24.9Q69.6 -27.2 72.4 -30.6Q75.2 -34 76.6 -38L76.2 -53.8L80.6 -52.8Q76.8 -50.4 72.2 -49Q67.6 -47.6 62.9 -46.8Q58.2 -46 53.7 -45.1Q49.2 -44.2 45.7 -42.8Q42.2 -41.4 40.2 -39Q38.2 -36.6 38.2 -32.4Q38.2 -26.8 42 -23.4Q45.8 -20 51.8 -20Z M123.4 0V-144H155V0Z M220.6 2.8Q204.6 2.8 192.3 -3.4Q180 -9.6 173 -22Q166 -34.4 166 -53Q166 -71.6 173 -83.9Q180 -96.2 192.4 -102.3Q204.8 -108.4 220.8 -108.4Q236.8 -108.4 249.2 -102.2Q261.6 -96 268.6 -83.7Q275.6 -71.4 275.6 -52.8Q275.6 -33.8 268.4 -21.4Q261.2 -9 248.7 -3.1Q236.2 2.8 220.6 2.8ZM221.6 -20.6Q228.8 -20.6 233.6 -23.9Q238.4 -27.2 240.8 -34Q243.2 -40.8 243.2 -50.8Q243.2 -61.4 240.6 -68.7Q238 -76 232.9 -79.9Q227.8 -83.8 219.8 -83.8Q213 -83.8 208.1 -80.5Q203.2 -77.2 200.8 -70.4Q198.4 -63.6 198.4 -53.4Q198.4 -37 204.5 -28.8Q210.6 -20.6 221.6 -20.6Z M286.4 0V-63.6V-105.6H312.4L312.8 -74.6H316.8Q319.4 -85.8 324.2 -93.4Q329 -101 336.4 -104.7Q343.8 -108.4 353.8 -108.4Q372.4 -108.4 382.1 -95.4Q391.8 -82.4 391.8 -54V0H359.4V-50.4Q359.4 -66.8 354.7 -74.3Q350 -81.8 340.8 -81.8Q333.2 -81.8 328.3 -77.2Q323.4 -72.6 321 -65Q318.6 -57.4 318.6 -48V0Z M479.6 33.8V4Q479.6 -0.8 480.3 -5.9Q481 -11 482.2 -16.7Q483.4 -22.4 484.6 -28H480.4Q477.2 -17.8 472.5 -10.9Q467.8 -4 460.9 -0.6Q454 2.8 444 2.8Q430 2.8 420.5 -4.4Q411 -11.6 406.2 -24Q401.4 -36.4 401.4 -52Q401.4 -69.6 406.8 -82.2Q412.2 -94.8 422.4 -101.6Q432.6 -108.4 446.4 -108.4Q455.8 -108.4 463.1 -104.9Q470.4 -101.4 475.1 -94.2Q479.8 -87 481.4 -75.6H485.6V-105.4H512V-52.8V33.8ZM456.4 -22.6Q460.8 -22.6 464.4 -24.2Q468 -25.8 470.8 -28.6Q473.6 -31.4 475.6 -34.9Q477.6 -38.4 478.6 -42.2Q479.6 -46 479.6 -49.8V-54.2Q479.6 -58.4 478.4 -63.3Q477.2 -68.2 474.6 -72.5Q472 -76.8 467.7 -79.5Q463.4 -82.2 457.2 -82.2Q450.6 -82.2 445.6 -78.5Q440.6 -74.8 438 -68Q435.4 -61.2 435.4 -51.8Q435.4 -43.2 437.9 -36.6Q440.4 -30 445.1 -26.3Q449.8 -22.6 456.4 -22.6Z" fill={color} />
    </svg>
  );
}

/** Mark + wordmark lockup. */
export function Lockup({ dark = false, className }: { dark?: boolean; className?: string }) {
  return (
    <span className={`inline-flex items-center gap-[0.35em] ${className ?? ""}`}>
      <Mark
        className="h-[1em] w-auto"
        leader={dark ? "var(--color-volt)" : "var(--color-forest)"}
        follower={dark ? "var(--color-lilac)" : "var(--color-plum)"}
      />
      <Wordmark className="h-[1.1em] w-auto" color={dark ? "var(--color-cream)" : "var(--color-forest)"} />
    </span>
  );
}
