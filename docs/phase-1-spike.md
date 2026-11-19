# Phase 1.1 · Loop spike runbook (Lasna + Base Sepolia)

Goal: prove that a leader's trade on Base Sepolia triggers `react()` on Reactive Lasna, which calls back
into a contract on Base Sepolia that copies the trade. If this works, subscriptions, callback delivery,
callback authentication and billing all work, before the full contracts are built.

What gets deployed:

| Chain | Contract | Role |
|---|---|---|
| Base Sepolia (84532) | `MockERC20` ×2 | Mock USDG (6 decimals) and mock NVDA (18 decimals). Dev only. |
| Base Sepolia | `MockVenue` | Fixed-price "pool". A buy emits `Transfer(venue → leader)` on NVDA. |
| Base Sepolia | `SpikeReceiver` | Stand-in for executor + vault. Spends $10 of USDG on each copied buy. |
| Reactive Lasna (5318007) | `AlonqReactive` | The real reactive contract, watching the leader's NVDA transfers on Base Sepolia. |

The same flow already passes locally: `forge test --match-contract SpikeLoop`.

All commands run from `contracts/`.

## 1. A dev key (5 minutes)

Use a fresh key that only ever holds testnet funds.

```bash
cast wallet new                         # prints an address and a private key
cp .env.example .env                    # .env is gitignored
# put the private key in PRIVATE_KEY= in contracts/.env
source .env && export ADDR=$(cast wallet address --private-key $PRIVATE_KEY)
```

## 2. Testnet funds

1. **Base Sepolia ETH.** Get about 0.1 ETH from a Base Sepolia faucet (Coinbase Developer Platform,
   Alchemy or QuickNode faucets) for `$ADDR`.
2. **lREACT on Lasna.** Reactive's faucet contract on Base Sepolia swaps ETH for lREACT at 1 ETH → 100 lREACT.
   **Never send more than 5 ETH in one transaction: amounts above 5 ETH are lost.** 0.05 ETH gives 5 lREACT,
   which covers this spike (about 0.24 lREACT of gas plus 2 lREACT of funding).

   ```bash
   cast send 0x2afaFD298b23b62760711756088F75B7409f5967 "request(address)" $ADDR \
     --value 0.05ether --rpc-url $BASE_SEPOLIA_RPC --private-key $PRIVATE_KEY
   ```

3. Check both balances:

   ```bash
   cast balance $ADDR --ether --rpc-url $BASE_SEPOLIA_RPC
   cast balance $ADDR --ether --rpc-url $LASNA_RPC
   ```

## 3. Deploy

```bash
forge script script/DeploySpike.s.sol --multi --broadcast
```

The script deploys to Base Sepolia, then Lasna, and writes the addresses to
`deployments/spike-lasna-base-sepolia.json`. It predicts the reactive contract's Lasna address from the
deployer's nonce, so don't send other Lasna transactions from this key while it runs. If it stops with
"reactive address != prediction", just run it again.

Defaults (override in `.env`): the leader is the deployer, 2 lREACT goes to `AlonqReactive`, and
0.005 ETH goes to `SpikeReceiver` for callback fees.

## 4. Trade as the leader

```bash
forge script script/TradeSpike.s.sol --rpc-url $BASE_SEPOLIA_RPC --broadcast
```

The leader buys $50 of mock NVDA from the venue.

## 5. Check each hop

Base Sepolia's public RPC only answers log queries spanning **200 blocks or fewer**, so query from the
leader's block. (On macOS, avoid `seq` for block ranges: it prints large numbers as `6.07e+07`.)

```bash
export RC=$(jq -r .reactive deployments/spike-lasna-base-sepolia.json)
export RX=$(jq -r .receiver deployments/spike-lasna-base-sepolia.json)
export LB=$(cast receipt $(jq -r '.receipts[-1].transactionHash' broadcast/TradeSpike.s.sol/84532/run-latest.json) blockNumber --rpc-url $BASE_SEPOLIA_RPC)

# Hop 1 · Lasna saw the trade (react() ran and requested a callback)
cast logs --address $RC "TradeDetected(uint256,address,address,bool,uint256)" \
  --from-block $(( $(cast block-number --rpc-url $LASNA_RPC) - 500 )) --rpc-url $LASNA_RPC

# Hop 2 · the callback landed on Base Sepolia and the copy happened (within ~200 blocks of the leader)
cast logs --address $RX "SpikeCopied(uint256,address,address,bool,uint256,uint256)" \
  --from-block $LB --to-block $((LB + 199)) --rpc-url $BASE_SEPOLIA_RPC
```

Or on the explorers: `https://lasna.reactscan.net/address/$RC` and `https://sepolia.basescan.org/address/$RX`.

**Done when** both logs show the same `tradeId`. Record in `docs/implementation-plan.md`:
the leader's transaction, the Lasna `react()` transaction, the Base Sepolia callback transaction, and
the time between the leader's block and the callback's block (the lag).

First run (20 Nov): leader trade → copy in **2 s**. See the plan, step 1.1, for the transactions.

## If nothing arrives

| Symptom | Check |
|---|---|
| No `TradeDetected` on Lasna | Is the reactive contract in debt? `cast call 0x8888888888888888888888888888888888888888 "debt(address)(uint256)" $RC --rpc-url $LASNA_RPC`. Any debt stops execution. Top up with `cast send $RC --value 1ether --rpc-url $LASNA_RPC --private-key $PRIVATE_KEY`. |
| `TradeDetected` but no `SpikeCopied` | Is the receiver in debt with the callback proxy? `cast call 0x476F44b11F5C942c58f4c8E3d0300E5710743585 "debt(address)(uint256)" $RX --rpc-url $BASE_SEPOLIA_RPC`. Send it Base Sepolia ETH, then `cast send $RX "coverDebt()" …`. |
| Callback reverted on Base Sepolia | Look up the callback transaction on Basescan. `CallbackNotAuthorized` means the receiver was deployed with the wrong reactive address (rerun the deploy). |
| Leader's trade ignored | The trade must come from the venue to the leader. Gifts and wallet moves are ignored on purpose. Trades less than 3 seconds apart are debounced. |
