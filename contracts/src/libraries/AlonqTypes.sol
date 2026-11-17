// SPDX-License-Identifier: MIT
pragma solidity ^0.8.29;

/// @notice A follower's copy rules. Amounts in USDG (6 decimals), ratios in basis points.
struct Rules {
    uint16 copyBps; // share of the leader's trade notional to copy (1000 = 10%)
    uint128 maxPerTrade; // cap per copied buy
    uint16 bandBps; // max deviation from the Chainlink reference price (100 = 1%)
    uint16 maxTokenBps; // max share of vault value held in one token
    uint128 stopFloor; // stop-loss floor in USDG value, 0 = off
    uint8 closedMode; // 0 = skip while the market is closed, 1 = follow with closedBandBps
    uint16 closedBandBps;
}

enum Outcome {
    Copied,
    Skipped
}

/// @notice Every reason a copy can be refused. Shown verbatim (in plain words) in the app's copy log.
enum SkipReason {
    None,
    Paused,
    Stopped,
    TokenNotListed,
    MarketClosed,
    PriceBand,
    Exposure,
    TooSmall,
    NoBalance,
    Cooldown,
    SwapFailed
}
