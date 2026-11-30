// SPDX-License-Identifier: MIT
pragma solidity ^0.8.29;

/// @notice The parts of a Robinhood Stock Token (ERC-20 + ERC-8056) that ALONQ reads.
/// @dev Raw balances never change on a split or dividend; `uiMultiplier` does, and `balanceOfUI` gives
/// the share amount for display. The Chainlink feed price already includes the multiplier, so it must
/// never be applied again to value a raw balance.
interface IStockToken {
    /// @notice True while a corporate action is being processed and the price oracle is paused.
    /// Advisory (not enforced onchain); ALONQ skips copies while it's set.
    function oraclePaused() external view returns (bool);

    function uiMultiplier() external view returns (uint256);

    /// @notice The multiplier from `effectiveAt` on (equal to `uiMultiplier` when no change is scheduled).
    function newUIMultiplier() external view returns (uint256);

    /// @notice When the scheduled multiplier takes effect (0: never scheduled).
    function effectiveAt() external view returns (uint256);

    /// @notice The issuer paused the token: transfers, and so any trade, revert.
    function paused() external view returns (bool);

    function tokenPaused() external view returns (bool);

    function balanceOfUI(address account) external view returns (uint256);
}
