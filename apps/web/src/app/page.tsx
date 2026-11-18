import { Hero } from "@/components/hero/hero";
import { Nav } from "@/components/site/nav";
import { Problem } from "@/components/sections/problem/problem";
import { Solution } from "@/components/sections/solution/solution";
import { Reactive } from "@/components/sections/reactive/reactive";

export default function Home() {
  return (
    <main>
      <Hero nav={<Nav />} />
      <Problem />
      <Solution />
      <Reactive />
    </main>
  );
}
