<p align="center"><img src="apps/web/public/brand/alonq-lockup-light.svg" alt="alonq" height="72"></p>

**Keyless copy trading for tokenized stocks.** Follow a trader on Robinhood Chain from your own vault: Reactive Network watches their Stock Token trades and copies them in about a second, checked against Chainlink prices. No keys handed over, no server in the money path.

Built for the Reactive Omni Buildathon, *Set It and Forget It* track.

## Repo

```
apps/web     Next.js 16 app (Tailwind 4, GSAP, Lenis, Motion, wagmi, viem, RainbowKit)
contracts    Foundry workspace (Reactive Omni + Robinhood Chain contracts)
```

## Quick start

```bash
pnpm install
cp apps/web/.env.example apps/web/.env.local
pnpm dev                 # http://localhost:3000

./contracts/setup.sh     # first time: Solidity libraries
pnpm contracts:test
```

Requires Node 22+, pnpm 10, Foundry.

## How it works

1. A leader trades a Stock Token on Uniswap from their own wallet.
2. `AlonqReactive` on Reactive Network sees the token's `Transfer` to or from a known venue and requests a callback.
3. `AlonqExecutor` on Robinhood Chain authenticates it and calls each follower's `AlonqVault`.
4. Each vault copies at a proportional size, but only within the follower's rules (price band against Chainlink, caps, market hours, stop-loss), and logs a copy or a skip with the reason.

## Design

Cream, forest and volt, flat colour only. Bricolage Grotesque, Instrument Sans, JetBrains Mono.
Animation runs on GSAP (ScrollTrigger, SplitText, DrawSVG, MorphSVG, all bundled since 3.13) with Lenis smooth scroll, and respects `prefers-reduced-motion`.
