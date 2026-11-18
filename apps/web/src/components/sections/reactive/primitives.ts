/** The four Reactive primitives ALONQ is built on, copied from docs/prototypes/landing.html. */

export type Primitive = { label: string; title: string; text: string; code: string };

export const primitives: readonly Primitive[] = [
  {
    label: "01 · Subscribe",
    title: "Watch one wallet",
    text: "A filtered subscription to the leader's Stock Token transfers. Nothing else wakes it up.",
    code: "subscribe(4663, NVDA,\n  Transfer, *, leader)",
  },
  {
    label: "02 · React",
    title: "Decide onchain",
    text: "Is it a real trade? Is the leader cooling down? The logic runs in a contract, not a server.",
    code: "react(LogRecord log)",
  },
  {
    label: "03 · Callback",
    title: "Act on the vault",
    text: "An authenticated cross-chain call to the executor, which only vault rules can act on.",
    code: "requestCallbackV_1_0(\n  executor, payload)",
  },
  {
    label: "04 · Continue",
    title: "Keep going alone",
    text: "Big followings continue batch by batch, and a cron sweep checks stop-losses when no one trades.",
    code: "BatchPending → callback\nCron1000 → sweep",
  },
];
