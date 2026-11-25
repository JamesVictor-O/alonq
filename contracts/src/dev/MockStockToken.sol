// SPDX-License-Identifier: MIT
pragma solidity ^0.8.29;

import { MockERC20 } from "./MockERC20.sol";

/// @title MockStockToken
/// @notice DEV ONLY. A mock Robinhood Stock Token: 18 decimals, mintable, with the issuer's oraclePaused
/// flag and ERC-8056's uiMultiplier. Raw balances never change on a split; the multiplier does, and
/// balanceOfUI shows the share amount.
contract MockStockToken is MockERC20 {
    bool public oraclePaused;
    /// @notice 1e18 = 1x. A 2-for-1 split makes it 2e18.
    uint256 public uiMultiplier = 1e18;

    event UIMultiplierUpdated(uint256 multiplier);

    constructor(string memory name_, string memory symbol_) MockERC20(name_, symbol_, 18) { }

    function setOraclePaused(bool paused) external {
        oraclePaused = paused;
    }

    function setUIMultiplier(uint256 multiplier) external {
        uiMultiplier = multiplier;
        emit UIMultiplierUpdated(multiplier);
    }

    function balanceOfUI(address account) external view returns (uint256) {
        return balanceOf(account) * uiMultiplier / 1e18;
    }
}
