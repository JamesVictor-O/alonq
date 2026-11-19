// SPDX-License-Identifier: MIT
pragma solidity ^0.8.29;

/// @notice A follower's copy rules. Amounts in USDG units, ratios in basis points (10_000 = 100%).
/// @dev Shown in the app as sentences, e.g. "Copy 10% of each trade, up to $25."
struct Rules {
    uint16 copyBps; // share of the leader's trade notional to copy (1000 = 10%)
    uint128 maxPerTrade; // USDG cap per copied buy
    uint16 bandBps; // max deviation from the Chainlink reference price (100 = 1%)
    uint16 maxTokenBps; // max share of vault value held in one token (4000 = 40%)
    uint128 stopFloor; // stop-loss floor in USDG value; 0 = off
    uint8 closedMode; // 0 = skip while the market is closed, 1 = follow with closedBandBps
    uint16 closedBandBps; // band used while the market is closed (closedMode 1); must be <= bandBps
}

/// @notice Whether a vault copies the leader.
/// Active: copies buys and sells. SellsOnly: stops new buys but still exits when the leader exits,
/// so the follower is never stuck holding something the leader sold. Paused: copies nothing.
enum Mode {
    Active,
    SellsOnly,
    Paused
}

enum Outcome {
    Copied,
    Skipped
}

/// @notice Every reason a copy can be refused. Shown in plain words in the app's copy log.
enum SkipReason {
    None,
    Paused, // the vault's mode doesn't copy this side of the trade
    Stopped, // the stop-loss fired; the vault no longer copies
    TokenNotListed, // not on the official Stock Token list (or deactivated)
    MarketClosed, // the reference price is stale or paused and the follower's rule is "skip"
    PriceBand, // the pool was further from the reference price than the follower allows
    Exposure, // the buy would push one stock above the follower's per-stock limit
    TooSmall, // the copy would be smaller than the minimum trade
    NoBalance, // nothing to spend (buys) or nothing held (sells)
    Cooldown, // reserved: the leader traded again within the cooldown (filtered on Reactive)
    SwapFailed // the swap reverted for a reason other than the price band
}

library RulesLib {
    uint16 internal constant BPS = 10_000;
    uint16 internal constant MAX_BAND_BPS = 500; // 5%: wider than this isn't a price check

    error InvalidRules();

    function validate(Rules memory r) internal pure {
        if (
            r.copyBps == 0 || r.copyBps > BPS || r.maxPerTrade == 0 || r.bandBps == 0
                || r.bandBps > MAX_BAND_BPS || r.maxTokenBps == 0 || r.maxTokenBps > BPS || r.closedMode > 1
                || r.closedBandBps > r.bandBps || (r.closedMode == 1 && r.closedBandBps == 0)
        ) revert InvalidRules();
    }
}
