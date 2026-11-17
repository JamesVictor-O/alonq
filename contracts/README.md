# ALONQ contracts

Foundry workspace. Solidity 0.8.30.

| Contract | Chain | Role |
|---|---|---|
| `AlonqReactive` | Reactive Network (1597) | Watches leaders' Stock Token transfers, asks for callbacks |
| `AlonqExecutor` | Robinhood Chain (4663) | Authenticated callback recipient, walks follower vaults in batches |
| `AlonqVault` | Robinhood Chain | One per follower; holds funds, enforces the follower's rules |
| `TokenRegistry` | Robinhood Chain | Official Stock Tokens and their Chainlink feeds, behind a timelock |
| `LeaderRegistry` | Robinhood Chain | Leader opt-in, fee, listing |

```bash
./setup.sh          # first time only: installs forge-std, reactive-lib-omni, OpenZeppelin
forge build
forge test -vvv
```

Core copy logic (sizing, price band, swaps, stop-loss, batch continuation) is marked `TODO(core)`.
See the PRD, sections 9 to 11.
