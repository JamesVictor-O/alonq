/** The three stops on the solution rail, copied from docs/prototypes/landing.html (#how). */

export type Step = {
  /** Scroll progress (0–1) at which the traveller reaches this step. */
  at: number;
  label: string;
  title: string;
  text: string;
  /** Code chip for onchain proof, or a volt tag for the outcome. */
  proof: { kind: "code" | "tag"; text: string };
};

export const steps: readonly Step[] = [
  {
    at: 0,
    label: "01 · Robinhood Chain",
    title: "The trader trades",
    text: "They buy NVDA on Uniswap from their own wallet. Nothing changes for them.",
    proof: { kind: "code", text: "Transfer(pool → leader)" },
  },
  {
    at: 0.5,
    label: "02 · Reactive Network",
    title: "Reactive reacts",
    text: "A reactive contract sees that exact event and calls back to Robinhood Chain. No bot, no polling.",
    proof: { kind: "code", text: "react(log) → callback" },
  },
  {
    at: 1,
    label: "03 · Your vault",
    title: "You trade along",
    text: "Your vault checks your rules, then makes the same trade at your size. Or skips it and tells you why.",
    proof: { kind: "tag", text: "Copied · +1.1s" },
  },
];
