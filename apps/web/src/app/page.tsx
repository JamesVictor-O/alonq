import { Hero } from "@/components/hero/hero";
import { Nav } from "@/components/site/nav";
import { Footer } from "@/components/site/footer";
import { Problem } from "@/components/sections/problem/problem";
import { Solution } from "@/components/sections/solution/solution";
import { Reactive } from "@/components/sections/reactive/reactive";
import { Closing } from "@/components/sections/closing/closing";
import { TransitionReady } from "@/components/transition/transition-provider";

export default function Home() {
  return (
    <>
      <TransitionReady />
      <main>
        <Hero nav={<Nav />} />
        <Problem />
        <Solution />
        <Reactive />
        <Closing />
      </main>
      <Footer />
    </>
  );
}
