// SPDX-License-Identifier: MIT
pragma solidity ^0.8.29;

import { IAggregatorV3 } from "../interfaces/IAggregatorV3.sol";

/// @title MockFeed
/// @notice DEV ONLY. A Chainlink-style price feed whose answer and update time can be set.
contract MockFeed is IAggregatorV3 {
    uint8 public immutable decimals;
    int256 public answer;
    uint256 public updatedAt;
    uint80 public round;

    constructor(uint8 decimals_, int256 answer_) {
        decimals = decimals_;
        set(answer_);
    }

    /// @notice New answer, updated now.
    function set(int256 answer_) public {
        setAt(answer_, block.timestamp);
    }

    function setAt(int256 answer_, uint256 updatedAt_) public {
        (answer, updatedAt) = (answer_, updatedAt_);
        round++;
    }

    function latestRoundData() external view returns (uint80, int256, uint256, uint256, uint80) {
        return (round, answer, updatedAt, updatedAt, round);
    }
}
