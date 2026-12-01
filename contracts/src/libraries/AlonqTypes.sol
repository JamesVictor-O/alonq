// SPDX-License-Identifier: MIT
pragma solidity ^0.8.29;

/// @notice A follower's copy rules. USD amounts are in USDG units (6 decimals); ratios in basis points.
/// @dev Shown in the app as sentences, e.g. "Copy 10% of each trade, up to $25 per trade."
struct Rules {
    uint16 copyBps; // share of the leader's trade, valued in USD at the feed price (1000 = 10%)
    uint16 maxPerStockBps; // most of the vault's value in one stock (4000 = 40%)
    uint16 weekdayGuardBps; // price guard while the feed is live (100 = 1%)
    uint16 offHoursGuardBps; // price guard against a held (weekend / overnight) price (200 = 2%)
    bool followSells; // copy the leader's sells (the same share of the position)
    uint128 maxPerTradeUsd; // most USDG spent on one copied buy
    uint128 stopLossFloorUsd; // sell everything and stop below this vault value; 0 = off
    uint128 minTradeUsd; // smaller copies are skipped (default $5)
    uint128 minLeaderTradeUsd; // only copy leader buys of at least this much; 0 = off
}

/// @notice Active copies buys and sells. SellsOnly ("paused" in the app) stops new buys but still follows
/// the leader out of positions. Paused copies nothing. The stop-loss applies in every mode.
enum Mode {
    Active,
    SellsOnly,
    Paused
}

enum Outcome {
    Copied,
    Skipped
}

/// @notice How the price guard was chosen. LIVE: the feed updated within its live staleness (market open).
/// HELD: older than that but within maxHeldAge (weekends, overnight): compared to the last real price.
enum GuardMode {
    Live,
    Held
}

/// @notice Every reason a copy can be refused, shown in plain words in the app's activity list.
enum SkipReason {
    None,
    Paused, // the vault's mode doesn't copy this side
    TooSmall, // the follower's share of the trade is under minTradeUsd
    PerTradeCap, // the per-trade cap brought the copy under minTradeUsd
    StockLimit, // the per-stock limit left less than minTradeUsd of room
    NoCash, // not enough USDG for minTradeUsd (plus the fee)
    PriceGuard, // the pool was further from the feed price than the guard allows
    StalePrice, // the feed is older than maxHeldAge
    SequencerDown, // the L2 sequencer is down or inside its grace period
    CorporateAction, // the issuer paused the oracle (split, dividend)
    NotHeld, // a sell for a token the vault doesn't own
    ExecutionFailed, // the vault call failed (reported by the executor) or the swap failed for another reason
    Stopped, // the stop-loss fired; the vault no longer copies
    NotListed, // not on the official Stock Token list
    BadPrice, // the feed answered <= 0 or never updated
    SellsOff, // the follower doesn't copy sells
    LeaderTradeSmall, // the leader's buy was under the follower's minLeaderTradeUsd filter
    TokenPaused, // the Stock Token itself is paused: it can't move, so nothing can trade it
    ClosingOnly, // the asset is restricted to closing positions: no new buys
    Halted, // the asset is halted: no new buys
    MonitorStale, // the stock-safety monitor hasn't reported recently: no new buys until it does
    MultiplierChange, // a corporate-action multiplier change is close, or the price hasn't caught up with it
    DailyLimit // the vault's rolling 24-hour buy or copy limit is used up (AlonqVault.setLimits)
}

/// @notice An asset's execution status, from the most restrictive source. Both restrictions block new copy
/// buys; neither blocks sells, which still pass every other check (and need the token itself to be movable).
enum AssetStatus {
    Active,
    ClosingOnly,
    Halted
}

/// @notice Who restricted an asset. Each source keeps its own restriction; one never clears another's.
enum RestrictionSource {
    Manual, // the registry owner
    Monitor // the offchain stock-safety monitor (restrict-only key)
}

library RulesLib {
    uint16 internal constant BPS = 10_000;
    /// @notice Hard cap on any price guard: wider than 5% isn't a price check.
    uint16 internal constant MAX_GUARD_BPS = 500;

    error InvalidRules();

    function validate(Rules memory r) internal pure {
        if (
            r.copyBps == 0 || r.copyBps > BPS || r.maxPerStockBps == 0 || r.maxPerStockBps > BPS
                || r.weekdayGuardBps == 0 || r.weekdayGuardBps > MAX_GUARD_BPS || r.offHoursGuardBps == 0
                || r.offHoursGuardBps > MAX_GUARD_BPS || r.minTradeUsd == 0 || r.maxPerTradeUsd == 0
        ) revert InvalidRules();
    }
}

/// @notice One leader trade as Reactive Network reported it, passed through the executor to every vault.
struct LeaderTrade {
    uint256 tradeId; // AlonqReactive's counter
    address leader;
    address token;
    bool isBuy;
    uint256 amount; // raw token units the leader received (buy) or sent (sell)
    bytes32 originTx; // the leader's transaction
    uint256 originBlock;
    /// @dev Sells: the share of the leader's position this sell took (1e18 = all), from AlonqReactive's
    /// record of the position just before it, so every batch and every later callback sees the same number.
    /// 0 when the position wasn't known (the executor then falls back to the leader's balance). Buys: 0.
    uint256 fraction;
    /// @dev The origin Transfer log's index in its transaction. With `originTx` it identifies the trade on the origin
    /// chain, the same on every delivery: the executor copies each (trade, vault) at most once by it.
    uint256 originLogIndex;
}
