import { twMerge } from "tailwind-merge";
import { LAUNCH_HREF, primaryPill } from "@/components/site/nav";
import { LaunchButton } from "@/components/launch-button";
import { ClosingTitle } from "./closing-title";
import { AppButton } from "@/components/how/app-button";

/**
 * Closing call to action, the top of the dark block that ends the page. The footer follows
 * it as its own landmark. Ported from docs/prototypes/landing.html (.close).
 */
export function Closing() {
  return (
    <section id="app" data-closing className="bg-forest px-[clamp(20px,3.2vw,48px)] pt-[clamp(96px,15vh,170px)] text-cream">
      <ClosingTitle />
      <div className="mt-14 flex flex-wrap items-end justify-between gap-10">
        <p className="m-0 max-w-[34ch] text-[19px] leading-[1.5] text-cream/87">
          Pick a trader. Set your rules. Your vault handles the rest, and your keys never leave you.
        </p>
        <div className="flex flex-wrap items-center gap-[22px]">
          <AppButton className="bg-volt text-forest" />
          <LaunchButton href={LAUNCH_HREF} className={twMerge(primaryPill, "border-[1.5px] border-lilac bg-transparent text-cream")}>
            Become a leader
          </LaunchButton>
        </div>
      </div>
    </section>
  );
}
