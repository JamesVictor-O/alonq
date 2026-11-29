import type { Metadata } from "next";
import { HowItWorks } from "@/components/how/how-it-works";
import { TransitionReady } from "@/components/transition/transition-provider";

export const metadata: Metadata = {
  title: "How it works",
  description: "How ALONQ copies stock traders onchain: your own vault, Reactive Network as the copy engine, and rules enforced in code.",
};

export default function HowItWorksPage() {
  return (
    <>
      <TransitionReady />
      <HowItWorks />
    </>
  );
}
