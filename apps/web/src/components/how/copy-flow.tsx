"use client";

import { useEffect, useRef, useState } from "react";
import { Pause, Play, ChevronLeft, ChevronRight } from "lucide-react";
import { twMerge } from "tailwind-merge";
import { useReducedMotion } from "@/lib/use-reduced-motion";

/**
 * One copied trade, step by step: a diagram of the two chains and Reactive Network between them, with a
 * step list beside it. Plays on its own while on screen; any click hands control to the reader.
 * Amounts are illustrative: Maya buys 2.5 NVDA at $220 ($550).
 */

type NodeKey = "maya" | "pool" | "token" | "reactive" | "proxy" | "exec" | "v1" | "v2" | "v3";
type EdgeKey = "e1" | "e2" | "e3" | "e4" | "e5" | "e6" | "e7" | "e8";

type Step = {
  title: string;
  body: string;
  log: string;
  nodes: NodeKey[];
  edges: EdgeKey[];
};

const STEPS: Step[] = [
  {
    title: "Maya trades, like she always does",
    body: "Maya swaps USDG for NVDA on Uniswap from her own wallet. No plugin, no API key, nothing new for her. The NVDA token records it as a transfer from the pool to Maya.",
    log: "NVDA.Transfer(from: pool, to: Maya, 2.5 NVDA)",
    nodes: ["maya", "pool", "token"],
    edges: ["e1", "e2"],
  },
  {
    title: "Reactive Network sees it",
    body: "ALONQ's reactive contract lives on Reactive Network, subscribed to exactly this: NVDA moving to or from Maya. The moment the event exists, Reactive runs the contract. Nobody's server was watching.",
    log: "AlonqReactive.react(log)  ·  subscription: NVDA Transfer, to = Maya",
    nodes: ["token", "reactive"],
    edges: ["e3"],
  },
  {
    title: "It checks that it's a real trade",
    body: "A gift, or Maya moving tokens between her own wallets, isn't a trade. Only transfers with a known trading pool count, and a short cooldown per trader stops spam.",
    log: "venue ✓   leader ✓   cooldown ✓   →  trade 0x7a3f…",
    nodes: ["reactive"],
    edges: [],
  },
  {
    title: "It calls back to Robinhood Chain",
    body: "Reactive delivers a callback to ALONQ's executor through Robinhood Chain's official callback proxy. The executor refuses any call that doesn't come from that proxy on behalf of ALONQ's reactive contract.",
    log: "callback proxy → AlonqExecutor.onLeaderTrade(Maya, NVDA, buy, 2.5)",
    nodes: ["reactive", "proxy", "exec"],
    edges: ["e4", "e5"],
  },
  {
    title: "Every vault decides for itself",
    body: "The executor goes through Maya's followers. Each vault sizes the copy by its owner's rules, checks NVDA's real share price from Chainlink, and swaps with a minimum it won't go below. One broken vault can't hold up the rest.",
    log: "vault.copyBuy(NVDA, $25)  ·  minimum out set from the Chainlink price",
    nodes: ["exec", "v1", "v2", "v3"],
    edges: ["e6", "e7", "e8"],
  },
  {
    title: "And tells you exactly what happened",
    body: "Each vault records a copy or a skip, with the reason. You read it in plain words in your copy log, about a second after Maya traded.",
    log: "CopyExecuted  ·  Bought NVDA for $25.00  ·  1.2s after Maya",
    nodes: ["v1", "v2", "v3"],
    edges: [],
  },
];

const STEP_MS = 5200;

// --------------------------------------------------------------------------------------- geometry

const W = 820;
const H = 520;
const NODES: Record<NodeKey, { x: number; y: number; w: number; h: number; title: string; sub: string }> = {
  maya: { x: 30, y: 70, w: 200, h: 70, title: "Maya's wallet", sub: "swaps USDG → NVDA" },
  pool: { x: 310, y: 70, w: 200, h: 70, title: "Uniswap pool", sub: "NVDA / USDG" },
  token: { x: 590, y: 70, w: 200, h: 70, title: "NVDA Stock Token", sub: "Transfer(pool → Maya)" },
  reactive: { x: 310, y: 222, w: 200, h: 70, title: "AlonqReactive", sub: "react()" },
  proxy: { x: 30, y: 400, w: 200, h: 70, title: "Callback proxy", sub: "official, Robinhood Chain" },
  exec: { x: 310, y: 400, w: 200, h: 70, title: "AlonqExecutor", sub: "finds Maya's followers" },
  v1: { x: 590, y: 362, w: 200, h: 44, title: "Your vault", sub: "" },
  v2: { x: 590, y: 414, w: 200, h: 44, title: "Ken's vault", sub: "" },
  v3: { x: 590, y: 466, w: 200, h: 44, title: "Ada's vault", sub: "" },
};

const curve = (x1: number, y1: number, x2: number, y2: number, vertical = false) => {
  if (vertical) {
    const my = (y1 + y2) / 2;
    return `M${x1} ${y1} C ${x1} ${my}, ${x2} ${my}, ${x2} ${y2}`;
  }
  const mx = (x1 + x2) / 2;
  return `M${x1} ${y1} C ${mx} ${y1}, ${mx} ${y2}, ${x2} ${y2}`;
};

const EDGES: Record<EdgeKey, string> = {
  e1: curve(230, 105, 310, 105),
  e2: curve(510, 105, 590, 105),
  e3: curve(690, 140, 510, 257, true),
  e4: curve(310, 257, 130, 400, true),
  e5: curve(230, 435, 310, 435),
  e6: curve(510, 435, 590, 384),
  e7: curve(510, 435, 590, 436),
  e8: curve(510, 435, 590, 488),
};

const LANES = [
  { y: 20, h: 150, label: "Robinhood Chain · where Maya trades", tone: "rh" },
  { y: 186, h: 128, label: "Reactive Network · the watcher", tone: "rx" },
  { y: 330, h: 190, label: "Robinhood Chain · the followers' vaults", tone: "rh" },
] as const;

/** What each vault shows as the story moves on. */
function vaultLine(k: "v1" | "v2" | "v3", step: number): { text: string; tone: "idle" | "work" | "ok" | "skip" } {
  if (step < 4) return { text: "waiting", tone: "idle" };
  if (step === 4) return { text: "checking rules + price…", tone: "work" };
  if (k === "v1") return { text: "✓ Copied · $25.00", tone: "ok" };
  if (k === "v2") return { text: "✓ Copied · $110.00", tone: "ok" };
  return { text: "Skipped · 40% NVDA limit", tone: "skip" };
}

// ------------------------------------------------------------------------------------------ view

export function CopyFlow() {
  const [step, setStep] = useState(0);
  const [playing, setPlaying] = useState(true);
  const [visible, setVisible] = useState(false);
  const reduced = useReducedMotion();
  const root = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = root.current;
    if (!el) return;
    const io = new IntersectionObserver(([e]) => setVisible(e.isIntersecting), { threshold: 0.35 });
    io.observe(el);
    return () => io.disconnect();
  }, []);

  const auto = playing && visible && !reduced;
  useEffect(() => {
    if (!auto) return;
    const id = setTimeout(() => setStep((s) => (s + 1) % STEPS.length), STEP_MS);
    return () => clearTimeout(id);
  }, [auto, step]);

  const go = (i: number) => {
    setPlaying(false);
    setStep((i + STEPS.length) % STEPS.length);
  };
  const s = STEPS[step];
  const done = new Set(STEPS.slice(0, step).flatMap((x) => x.edges));

  return (
    <div ref={root} className="grid gap-8 lg:grid-cols-[minmax(0,0.9fr)_minmax(0,1.35fr)] lg:gap-12">
      {/* Steps */}
      <ol className="m-0 flex list-none flex-col gap-2 p-0" aria-label="Steps of one copied trade">
        {STEPS.map((x, i) => {
          const active = i === step;
          return (
            <li key={x.title}>
              <button
                type="button"
                onClick={() => go(i)}
                aria-current={active ? "step" : undefined}
                className={twMerge(
                  "group relative w-full overflow-hidden rounded-[20px] border-[1.5px] px-5 py-4 text-left transition-colors duration-300",
                  active ? "border-forest bg-paper" : "border-transparent hover:bg-paper/60",
                )}
              >
                <span className="flex items-baseline gap-4">
                  <span
                    className={twMerge(
                      "font-mono text-[12.5px] tracking-[0.06em] transition-colors",
                      active ? "text-plum" : i < step ? "text-forest" : "text-muted",
                    )}
                  >
                    {String(i + 1).padStart(2, "0")}
                  </span>
                  <span className={twMerge("text-[17px] leading-snug", active ? "font-semibold text-forest" : "text-body")}>{x.title}</span>
                </span>
                <span
                  className={twMerge(
                    "grid transition-[grid-template-rows,opacity] duration-500 ease-(--ease-alonq)",
                    active ? "grid-rows-[1fr] opacity-100" : "grid-rows-[0fr] opacity-0",
                  )}
                >
                  <span className="overflow-hidden">
                    <span className="block pl-[38px] pt-2 text-[15px] leading-[1.55] text-body">{x.body}</span>
                  </span>
                </span>
                {active && auto && (
                  <span
                    key={step}
                    aria-hidden="true"
                    className="absolute inset-x-0 bottom-0 h-[3px] origin-left bg-volt"
                    style={{ animation: `how-progress ${STEP_MS}ms linear forwards` }}
                  />
                )}
              </button>
            </li>
          );
        })}
      </ol>

      {/* Diagram */}
      <div className="flex min-w-0 flex-col gap-3">
        <div className="overflow-hidden rounded-[28px] border-[1.5px] border-forest bg-paper">
          <div className="max-sm:overflow-x-auto">
            <svg
              viewBox={`0 0 ${W} ${H}`}
              role="img"
              aria-label={`Step ${step + 1} of ${STEPS.length}: ${s.title}`}
              className="block h-auto w-full font-sans max-sm:min-w-[560px]"
            >
              {LANES.map((l) => (
                <g key={l.y}>
                  <rect
                    x={12}
                    y={l.y}
                    width={W - 24}
                    height={l.h}
                    rx={18}
                    fill={l.tone === "rx" ? "var(--color-lilac)" : "var(--color-cream)"}
                    fillOpacity={l.tone === "rx" ? 0.28 : 1}
                    stroke="var(--color-line)"
                  />
                  <text x={30} y={l.y + 24} className="fill-muted font-mono text-[12px] uppercase tracking-[0.08em]">
                    {l.label}
                  </text>
                </g>
              ))}

              {(Object.keys(EDGES) as EdgeKey[]).map((k) => {
                const on = s.edges.includes(k);
                return (
                  <g key={k}>
                    <path
                      d={EDGES[k]}
                      fill="none"
                      stroke={on ? "var(--color-forest)" : done.has(k) ? "var(--color-forest-soft)" : "var(--color-line)"}
                      strokeWidth={on ? 2.5 : 1.5}
                      strokeDasharray={on ? "6 6" : done.has(k) ? undefined : "3 5"}
                      strokeLinecap="round"
                      style={on && !reduced ? { animation: "how-flow 0.7s linear infinite" } : undefined}
                      className="transition-[stroke] duration-300"
                    />
                    {on && !reduced && (
                      <circle r={6} fill="var(--color-volt)" stroke="var(--color-forest)" strokeWidth={1.5}>
                        <animateMotion dur="1.4s" repeatCount="indefinite" path={EDGES[k]} />
                      </circle>
                    )}
                  </g>
                );
              })}

              {(Object.keys(NODES) as NodeKey[]).map((k) => {
                const n = NODES[k];
                const on = s.nodes.includes(k);
                const isVault = k === "v1" || k === "v2" || k === "v3";
                const v = isVault ? vaultLine(k, step) : null;
                const fill = on
                  ? v?.tone === "ok"
                    ? "var(--color-volt)"
                    : v?.tone === "skip"
                      ? "var(--color-butter)"
                      : k === "reactive"
                        ? "var(--color-plum)"
                        : "var(--color-forest)"
                  : "var(--color-card)";
                const dark = on && fill !== "var(--color-volt)" && fill !== "var(--color-butter)";
                return (
                  <g key={k} className="transition-opacity duration-300" opacity={on || isVault ? 1 : 0.9}>
                    <rect
                      x={n.x}
                      y={n.y}
                      width={n.w}
                      height={n.h}
                      rx={isVault ? 12 : 16}
                      fill={fill}
                      stroke={on ? "var(--color-forest)" : "var(--color-line)"}
                      strokeWidth={on ? 1.5 : 1}
                      className="transition-[fill] duration-500"
                    />
                    {isVault ? (
                      <>
                        <text x={n.x + 16} y={n.y + 27} className={twMerge("text-[14px] font-semibold", dark ? "fill-cream" : "fill-forest")}>
                          {n.title}
                        </text>
                        <text
                          x={n.x + n.w - 14}
                          y={n.y + 27}
                          textAnchor="end"
                          className={twMerge("font-mono text-[11.5px]", dark ? "fill-mist" : on ? "fill-forest" : "fill-muted")}
                        >
                          {v!.text}
                        </text>
                      </>
                    ) : (
                      <>
                        <text x={n.x + 18} y={n.y + 31} className={twMerge("text-[17px] font-semibold", dark ? "fill-cream" : "fill-forest")}>
                          {n.title}
                        </text>
                        <text x={n.x + 18} y={n.y + 53} className={twMerge("font-mono text-[12px]", dark ? "fill-mist" : "fill-muted")}>
                          {n.sub}
                        </text>
                      </>
                    )}
                  </g>
                );
              })}

              {/* Step 3: what react() checks, beside the reactive contract. */}
              <g className="transition-opacity duration-500" opacity={step === 2 ? 1 : 0}>
                {["Swapped with a known pool", "Maya is a listed trader", "Outside the cooldown"].map((t, i) => (
                  <g key={t} transform={`translate(540 ${226 + i * 24})`}>
                    <circle cx={8} cy={-4} r={8} fill="var(--color-volt)" stroke="var(--color-forest)" />
                    <path d="M4 -4 l3 3 l5 -6" fill="none" stroke="var(--color-forest)" strokeWidth={1.8} strokeLinecap="round" />
                    <text x={24} y={0} className="fill-forest text-[13.5px] font-medium">
                      {t}
                    </text>
                  </g>
                ))}
              </g>

              {/* Step 5: Chainlink beside the vaults. */}
              <g className="transition-opacity duration-500" opacity={step === 4 ? 1 : 0}>
                <rect x={30} y={350} width={200} height={34} rx={17} fill="var(--color-card)" stroke="var(--color-forest)" />
                <text x={130} y={372} textAnchor="middle" className="fill-forest font-mono text-[12px]">
                  Chainlink: NVDA $220.00
                </text>
              </g>
            </svg>
          </div>
          <div className="flex items-center gap-3 border-t-[1.5px] border-forest bg-forest px-5 py-3.5 font-mono text-[12.5px] text-cream">
            <span className="shrink-0 text-volt">›</span>
            <span key={step} className="min-w-0 truncate motion-safe:animate-[how-type_0.5s_ease-out]">
              {s.log}
            </span>
          </div>
        </div>

        <div className="flex items-center justify-between gap-3">
          <p className="m-0 font-mono text-[12px] uppercase tracking-[0.08em] text-muted">
            Step {step + 1} of {STEPS.length} · Example amounts
          </p>
          <div className="flex items-center gap-2">
            <IconButton label="Previous step" onClick={() => go(step - 1)}>
              <ChevronLeft size={18} strokeWidth={1.8} />
            </IconButton>
            {!reduced && (
              <IconButton label={playing ? "Pause" : "Play"} onClick={() => setPlaying((p) => !p)}>
                {playing ? <Pause size={16} strokeWidth={1.8} /> : <Play size={16} strokeWidth={1.8} />}
              </IconButton>
            )}
            <IconButton label="Next step" onClick={() => go(step + 1)}>
              <ChevronRight size={18} strokeWidth={1.8} />
            </IconButton>
          </div>
        </div>
      </div>
    </div>
  );
}

function IconButton({ label, onClick, children }: { label: string; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      aria-label={label}
      onClick={onClick}
      className="grid size-10 place-items-center rounded-full border-[1.5px] border-forest text-forest transition-colors hover:bg-forest hover:text-volt"
    >
      {children}
    </button>
  );
}
