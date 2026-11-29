import Link from "next/link";
import { Lockup } from "@/components/brand/logo";
import { AppButton } from "@/components/how/app-button";
import { TransitionLink } from "@/components/transition/transition-link";

const links = [
  { href: "#problem", label: "Problem" },
  { href: "#how", label: "How it works" },
  { href: "#reactive", label: "Reactive" },
  { href: "/traders", label: "Traders" },
  { href: "#docs", label: "Docs" },
];

export const LAUNCH_HREF = "/app";

/** Shared pill button styles (nav "Launch app", hero "Start following", film "Close"). */
export const primaryPill =
  "group inline-flex h-12 items-center gap-[10px] rounded-full bg-forest px-[22px] text-[15px] font-semibold text-volt";

/**
 * The arrow inside a primary pill: nudges 4px right on hover. The brand fonts' latin subsets
 * have no U+2192, so it's set in the system UI face, as in the prototype, rather than in
 * next/font's Arial-based fallback.
 */
export function PillArrow() {
  return (
    <span aria-hidden="true" className="font-[system-ui] transition-transform duration-[400ms] ease-(--ease-alonq) group-hover:translate-x-1">
      &rarr;
    </span>
  );
}

/**
 * Hero nav. A server component; the hero's intro animates its direct children
 * (data-intro="nav"). Links underline-wipe in from the left on hover.
 */
export function Nav() {
  return (
    <nav aria-label="Main" className="relative z-[5] flex h-[92px] items-center justify-between">
      <Link data-intro="nav" href="/" aria-label="ALONQ home" className="flex items-center">
        <Lockup className="text-[30px]" />
      </Link>
      <div data-intro="nav" className="hidden items-center gap-[34px] text-[15px] font-medium lg:flex">
        {links.map((l) => {
          // In-page anchors stay plain links; only "Traders" crosses into the app.
          const Anchor = l.href.startsWith("/") ? TransitionLink : "a";
          return (
            <Anchor
              key={l.href}
              href={l.href}
              className="relative after:absolute after:inset-x-0 after:-bottom-[5px] after:h-[2px] after:origin-right after:scale-x-0 after:bg-forest after:transition-transform after:duration-[450ms] after:ease-(--ease-alonq) after:content-[''] hover:after:origin-left hover:after:scale-x-100"
            >
              {l.label}
            </Anchor>
          );
        })}
      </div>
      <AppButton data-intro="nav" />
    </nav>
  );
}
