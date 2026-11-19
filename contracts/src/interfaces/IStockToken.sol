// SPDX-License-Identifier: MIT
pragma solidity ^0.8.29;

/// @notice The parts of a Robinhood Stock Token (ERC-20 + ERC-8056) that ALONQ reads.
/// @dev Balances don't rebase; `uiMultiplier` is display-only. The Chainlink feed price already
/// includes the multiplier, so it must not be applied again.
interface IStockToken {
    /// @notice True while a corporate action is being processed and the price oracle is paused.
    /// Advisory (not enforced on-chain); ALONQ treats it like a stale price: market closed.
    function oraclePaused() external view returns (bool);
}
