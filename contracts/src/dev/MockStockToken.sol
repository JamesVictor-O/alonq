// SPDX-License-Identifier: MIT
pragma solidity ^0.8.29;

import { MockERC20 } from "./MockERC20.sol";

/// @title MockStockToken
/// @notice DEV ONLY. A mock Stock Token: 18 decimals, mintable, with the issuer's `oraclePaused` flag.
contract MockStockToken is MockERC20 {
    bool public oraclePaused;

    constructor(string memory name_, string memory symbol_) MockERC20(name_, symbol_, 18) { }

    function setOraclePaused(bool paused) external {
        oraclePaused = paused;
    }
}
