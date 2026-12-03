# ALONQ: Copy Trading Without Giving Up Control

**What if you could copy a trader's moves without giving them control of your money?**

Most copy trading runs on bots, custodial services or servers that trade on users' behalf. That forces a choice: follow a strategy, or keep control of your assets. **ALONQ removes that trade-off.**

ALONQ is a non-custodial copy-trading protocol for tokenized assets. Followers mirror a trader's eligible buys and sells. Each follower executes through their own onchain vault, under rules enforced in Solidity.

> A leader's trade is a signal, not permission to spend someone else's money.

## Links

- Demo video: https://youtu.be/kZMH9HWaeBY
- Live app (testnet): https://www.alonq.xyz
- Leader studio, where you make the leader trade and watch the copies: https://www.alonq.xyz/app/studio
- Code: https://github.com/JamesVictor-O/alonq
- Reactive contract on Reactscan: https://lasna.reactscan.net/address/0x81FcAC14cD9145A288D75249FE418c8B51399E22
- Indexer status: https://indexer-production-1c42b83b.up.railway.app/status

On 2 Dec 2026, Reactscan showed 65 reactive executions, 9 subscriptions and 24 callbacks for this contract. The reactive executions, callbacks and subscriptions tabs on that page show each one.

## How it works

1. **The leader trades** from their own wallet: a Uniswap v4 swap on Robinhood Chain, or a mock venue that emits the same `Swap` event on the testnet.
2. **Reactive sees it.** ALONQ's reactive contract is subscribed to the leader's Stock Token transfers and to the pools' `Swap` events. `react()` decides whether it's a real trade.
3. **Reactive calls back** to `AlonqExecutor` through the official callback proxy.
4. **Each vault decides for itself**, using its owner's rules: copy size, caps, exposure, a price guard, a stop-loss and 24-hour limits. It either copies, or skips and logs why.
5. **Failures are isolated.** One vault failing never blocks the others.
6. **Owners stay in control.** Pause, change rules or withdraw at any time.

## Why Reactive Network matters

Without Reactive, ALONQ would need a server that watches leaders, spots trades, triggers every follower and retries failures. That server would hold permission to trade every follower's account, which is exactly the custody risk users fear.

With Reactive:
- **Detection is onchain.** Filtered subscriptions plus `react()` in the ReactVM, all visible on Reactscan.
- **Triggering is onchain.** Reactive's signer delivers callbacks through the callback proxy, and the executor accepts nothing else.
- **No server holds keys.** A callback can only call vault functions bounded by each owner's rules, and it can never withdraw.

Reactive isn't an add-on in our stack. It is the copy engine.

## Deployed contracts: Reactive Lasna

Robinhood Chain's testnet isn't a Reactive origin, so the full loop runs on **Reactive Lasna (5318007)**, with **Base Sepolia (84532)** standing in for Robinhood Chain. Stock tokens, USDG and price feeds are mocks there.

- **AlonqReactive**, the copy engine: [0x81FcAC14cD9145A288D75249FE418c8B51399E22](https://lasna.reactscan.net/address/0x81FcAC14cD9145A288D75249FE418c8B51399E22)
- Deploy tx: [0xc83f2b31…](https://lasna.reactscan.net/tx/0xc83f2b31cdc8916884bd6bf8c142ea10824886feb2dfd5758eeb085e47883ba7)
- Reactive system contract: `0x8888888888888888888888888888888888888888`

Not yet deployed on Reactive mainnet. The Robinhood mainnet deploy script is ready.

## Deployed contracts: Base Sepolia

- AlonqExecutor (callback target): [0x05133207…98BF](https://sepolia.basescan.org/address/0x05133207d93D71bF64e7d7dD53Ba33f35aEE98BF)
- AlonqVaultFactory: [0xd6D1D75C…9d9f](https://sepolia.basescan.org/address/0xd6D1D75C225650dc03AC2817f074508aB7919d9f)
- TokenRegistry: [0x456dB5Ac…0216](https://sepolia.basescan.org/address/0x456dB5Ac92828B2f48bC0A68942932C415430216)
- LeaderRegistry: [0x7A324b69…2740](https://sepolia.basescan.org/address/0x7A324b691BFA2A123A4C4c58F205f6C514a72740)
- Mock venue (emits v4 `Swap`): [0x033D547b…3796](https://sepolia.basescan.org/address/0x033D547bF791FB3d94D60f2bBF415813b6B03796)
- Callback proxy: [0x476F44b1…3585](https://sepolia.basescan.org/address/0x476F44b11F5C942c58f4c8E3d0300E5710743585)

Every address and deploy transaction is in the [README](https://github.com/JamesVictor-O/alonq#deployments).

## Proof: buys and sells

Each pair below is the leader's trade, then Reactive's callback, both on Base Sepolia. Every callback is sent by Reactive's signer through the callback proxy.

- **Buy, copied by both vaults** (8 blocks): [trade](https://sepolia.basescan.org/tx/0x9462570f7f31cbc4ad17870da8de052c356d31957564f15585eec3930530a831) → [callback](https://sepolia.basescan.org/tx/0xfdb02a549cc3067883e8b68ccb597aa9a03acd1b634733193beb57102732840e)
- **Sell half, copied as half** (6 blocks): [trade](https://sepolia.basescan.org/tx/0x3391ec3d2c91889f49586828e0d7a9e3f31c7e6dd76b76c058cc13a492b5bf52) → [callback](https://sepolia.basescan.org/tx/0x7f19cba91a8b83fe8d07d4c82df9ca173ca386708634a9b3ed7f290a14624d09)

## Proof: rules and cron

- **Price guard** (5 blocks). The pool was 0.79% off the reference price: the vault with a 1% guard copied, the one with a 0.5% guard skipped. [trade](https://sepolia.basescan.org/tx/0x3bb5ebdef2fe1476af500c0769131c2b56abd5f5f47fdc2c1a3e296d0123ec65) → [callback](https://sepolia.basescan.org/tx/0x3f2acfb17d402652e75adfaf0c15336180d465ec31edad70294ee0d49ec5517e)
- **Cron stop-loss sweep**, delivered with its full 7M gas limit: [callback](https://sepolia.basescan.org/tx/0x85ef8fe46cfbde228119d1d24e53d5dba05f650aa975f59146e9e23e9faba2fe)

More trades, including one made from the live site, are in the [README](https://github.com/JamesVictor-O/alonq#proof-of-execution).

## Walkthrough: subscriptions

**1. At deploy.** The reactive contract subscribes to the executor's `FollowerCountChanged`, `LeaderPosition`, `BatchPending` and `SweepPending` events, plus a Reactive cron topic ([code](https://github.com/JamesVictor-O/alonq/blob/main/contracts/src/AlonqReactive.sol#L178-L185)).

**2. Per leader, at runtime.**
- On a leader's first follower, it adds two filtered `Transfer` subscriptions: tokens out (`topic1` = leader) and tokens in (`topic2` = leader). After the last follower leaves, it removes them ([code](https://github.com/JamesVictor-O/alonq/blob/main/contracts/src/AlonqReactive.sol#L438)).
- `setPools` subscribes to each registered pool's `Swap` ([code](https://github.com/JamesVictor-O/alonq/blob/main/contracts/src/AlonqReactive.sol#L469)).

## Walkthrough: react()

**3. Deciding what counts as a trade** ([code](https://github.com/JamesVictor-O/alonq/blob/main/contracts/src/AlonqReactive.sol#L196)). A leader's Stock Token transfer counts only if:
- the token is on the official list;
- the same transaction has a same-direction `Swap` in a registered pool.

This filters out gifts, wallet moves and liquidity changes, and works with any router. The copied amount is capped at what the pools actually swapped. Each origin log is applied once. A sell's fraction is fixed at detection.

**4. Fan-out.** Followers are split into batches of 4, with up to 8 parallel `requestCallbackV_1_0` calls, each with gas sized to its batch ([code](https://github.com/JamesVictor-O/alonq/blob/main/contracts/src/AlonqReactive.sol#L381)).

## Walkthrough: execution

**5. Authenticated delivery.** `onLeaderTrade` is guarded by `onlyServiceProvider` (the caller must be the callback proxy) and `onlyCallbackSender` (the requester must be ALONQ's reactive contract) ([code](https://github.com/JamesVictor-O/alonq/blob/main/contracts/src/AlonqExecutor.sol#L198)).

**6. Per vault.** Each vault gets 1.5M gas inside `try/catch`, and is copied at most once per trade. Followers who joined after the trade are skipped. The vault emits `Copied` or `Skipped(reason)`.

**7. Self-continuation.** If followers remain, the executor emits `BatchPending`, which the reactive contract hears and answers with the next batch. A lost batch can be re-requested and never double-copies.

**8. Cron.** Ticks trigger stop-loss sweeps ([code](https://github.com/JamesVictor-O/alonq/blob/main/contracts/src/AlonqExecutor.sol#L222)).

## Security model

- **Non-custodial.** One vault per follower. Only the owner withdraws, and swap output always returns to the vault.
- **Rules in Solidity:**
  - copy %, per-trade cap, 40% per-stock cap and minimum size;
  - a price guard on the executed swap against the reference feed;
  - stale-feed and sequencer checks;
  - a stop-loss.
- **Rolling 24-hour limits** per vault bound what a compromised callback path could do. Even then, it can never take the funds.
- **Owner controls never depend on the automation.**
- **Not trustless.** ALONQ trusts Reactive and the callback proxy to report trades truthfully, and the README states the worst case.

## Testing

- **Contracts:** 253 passed, 0 failed. This excludes the fork tests.
- **Robinhood fork tests** (real Stock Tokens, v4 pools, feeds): passed in earlier runs. On the last run the public RPC returned HTTP 403, so they need a private RPC to rerun.
- **Real-transaction replay:** 40 Robinhood receipts. 33 exact, 7 copied smaller or skipped, none copied too much or credited to the wrong trader.
- **Web:** 176 passed. **Indexer:** 55 passed.
- **Adversarial cases:** rolling limits, duplicate and out-of-order delivery, late recovery, failed swaps, permissions, and two leaders in one transaction (a real bug we found and fixed).

## Status and honest limits

- **Live on testnet:** buys, sells, price-guard skips, rule skips, cron sweeps, the indexer and the app.
- **Delay:** 5–9 Base Sepolia blocks (about 10–18 s) on testnet. Robinhood mainnet isn't measured yet.
- **Funding:** about 0.018 lREACT per `react()` run. When the contract ran dry, events were dropped, not queued. We recovered and documented it, and the app shows "copying stopped" when either contract is in debt.
- **Next:** Robinhood Chain mainnet with Reactive mainnet. Live mainnet callbacks are a milestone, not a completed claim.

## What users can do

- Discover and follow traders, ranked by how copyable their trades are.
- Mirror buys and sells automatically, at their own size.
- Set copy size, per-trade and per-stock limits, price protection, a stop-loss and daily limits.
- Pause, edit rules, or withdraw at any time.
- See every copy and skip, with the reason.
- Leaders trade as usual from their own wallet.

## The opportunity

Tokenized assets are making markets more accessible and programmable. People also need ways to discover strategies, follow experienced traders and automate their decisions, without surrendering custody or trusting an external service.

ALONQ is that missing layer: social trading with individual ownership and enforceable rules. We start with tokenized stocks and build toward copy trading across chains and markets.

**Follow the strategy. Keep control of your assets.**
