/**
 * The two event traces for "03 · Powered by Reactive", copied from
 * docs/prototypes/landing.html. Illustrative timing (the panel says so).
 */

/** Shared time axis, in seconds, for both modes, so the bot path is visibly longer. */
export const AXIS_SECONDS = 3.6;
/** Height of one lane, in px. */
export const LANE_PX = 92;
/** Lanes: 0 leader's wallet, 1 Reactive (or the bot), 2 follower vaults. */
export const LANES = 3;
/** The sweep runs this much slower than the trace's own clock. */
export const SWEEP_SLOWDOWN = 1.25;

export type Lane = 0 | 1 | 2;
/** default forest · rx plum · vt volt with a forest outline · bad persimmon · poll a hollow persimmon ring */
export type EventKind = "default" | "rx" | "vt" | "bad" | "poll";

export type TraceEvent = {
  t: number;
  lane: Lane;
  kind: EventKind;
  label?: string;
  /** Put the label above the dot instead of below it. */
  up?: boolean;
};

/** A dashed connector from one event to another. */
export type TraceLink = { from: { t: number; lane: Lane }; to: { t: number; lane: Lane } };

export type ModeKey = "reactive" | "bot";

export type TraceMode = {
  /** The middle lane changes with the architecture. */
  lane2: { label: string; sub: string };
  /** Keys held by a third party. */
  keys: "0" | "1";
  results: readonly [string, string, string];
  /** When the copy has landed, in trace seconds. */
  end: number;
  events: readonly TraceEvent[];
  links: readonly TraceLink[];
  /** Connector colour. */
  linkTone: "forest" | "persimmon";
  /** What the trace shows, for screen readers. */
  description: string;
};

const link = (t1: number, l1: Lane, t2: number, l2: Lane): TraceLink => ({ from: { t: t1, lane: l1 }, to: { t: t2, lane: l2 } });

export const modes: Record<ModeKey, TraceMode> = {
  reactive: {
    lane2: { label: "Reactive Network", sub: "AlonqReactive" },
    keys: "0",
    results: ["1.1 s", "Only you", "The chain"],
    end: 1.25,
    events: [
      { t: 0, lane: 0, kind: "default", label: "Transfer(pool → leader)" },
      { t: 0.32, lane: 1, kind: "rx", label: "react()", up: true },
      { t: 0.58, lane: 1, kind: "rx", label: "requestCallback" },
      { t: 1.05, lane: 2, kind: "vt" },
      { t: 1.12, lane: 2, kind: "vt", label: "3 vaults copy" },
      { t: 1.19, lane: 2, kind: "vt" },
    ],
    links: [link(0, 0, 0.32, 1), link(0.58, 1, 1.05, 2), link(0.58, 1, 1.12, 2), link(0.58, 1, 1.19, 2)],
    linkTone: "forest",
    description:
      "With Reactive: the leader's transfer triggers react() at 0.32 seconds and a callback at 0.58 seconds, and three vaults copy at about 1.1 seconds. No third party holds keys.",
  },
  bot: {
    lane2: { label: "Bot server", sub: "Polls every second" },
    keys: "1",
    results: ["3.2 s", "The bot too", "Their server"],
    end: 3.35,
    events: [
      { t: 0, lane: 0, kind: "default", label: "Transfer(pool → leader)" },
      { t: 0.9, lane: 1, kind: "poll", label: "poll · nothing" },
      { t: 1.9, lane: 1, kind: "poll", label: "poll · found it", up: true },
      { t: 2.35, lane: 1, kind: "bad", label: "signs with your key" },
      { t: 3.2, lane: 2, kind: "bad", label: "Fills at a worse price", up: true },
    ],
    links: [link(0, 0, 1.9, 1), link(2.35, 1, 3.2, 2)],
    linkTone: "persimmon",
    description:
      "With a bot: a server polls every second and finds the leader's transfer at 1.9 seconds, signs with your key at 2.35 seconds, and your copy fills at about 3.2 seconds, at a worse price. A third party holds a key.",
  },
};

/** Position on the time axis as a percentage of the plot width. */
export const xPercent = (t: number) => (t / AXIS_SECONDS) * 100;

/** Centre of a lane, in px from the top of the plot. */
export const laneY = (lane: Lane) => (lane + 0.5) * LANE_PX;

export const formatClock = (t: number) => `t = ${t.toFixed(3)} s`;
