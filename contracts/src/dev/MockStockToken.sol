// SPDX-License-Identifier: MIT
pragma solidity ^0.8.29;

import { MockERC20 } from "./MockERC20.sol";

/// @title MockStockToken
/// @notice DEV ONLY. A mock Robinhood Stock Token: 18 decimals, mintable, with the issuer's controls as the
/// real token exposes them: oraclePaused, a token pause that blocks transfers, and ERC-8056's uiMultiplier
/// with a scheduled change (newUIMultiplier from effectiveAt). Raw balances never change on a split; the
/// multiplier does, and balanceOfUI shows the share amount.
contract MockStockToken is MockERC20 {
    bool public oraclePaused;
    bool public paused;
    uint256 internal multiplier = 1e18; // 1e18 = 1x; a 2-for-1 split makes it 2e18
    uint256 internal nextMultiplier = 1e18;
    uint256 public effectiveAt;

    event UIMultiplierUpdated(uint256 multiplier);

    error TokenIsPaused();

    constructor(string memory name_, string memory symbol_) MockERC20(name_, symbol_, 18) { }

    function setOraclePaused(bool p) external {
        oraclePaused = p;
    }

    function setPaused(bool p) external {
        paused = p;
    }

    function tokenPaused() external view returns (bool) {
        return paused;
    }

    /// @notice Change the multiplier now.
    function setUIMultiplier(uint256 m) external {
        (multiplier, nextMultiplier, effectiveAt) = (m, m, 0);
        emit UIMultiplierUpdated(m);
    }

    /// @notice Schedule `m` to take effect at `at`, as the issuer's updateMultiplier(m, at) does.
    function scheduleMultiplier(uint256 m, uint256 at) external {
        multiplier = uiMultiplier();
        (nextMultiplier, effectiveAt) = (m, at);
    }

    function uiMultiplier() public view returns (uint256) {
        return effectiveAt != 0 && block.timestamp >= effectiveAt ? nextMultiplier : multiplier;
    }

    function newUIMultiplier() external view returns (uint256) {
        return nextMultiplier;
    }

    function balanceOfUI(address account) external view returns (uint256) {
        return balanceOf(account) * uiMultiplier() / 1e18;
    }

    function _update(address from, address to, uint256 value) internal override {
        if (paused) revert TokenIsPaused();
        super._update(from, to, value);
    }
}
