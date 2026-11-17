// SPDX-License-Identifier: MIT
pragma solidity ^0.8.29;

/// @notice Minimal Chainlink price feed interface (Robinhood Stock Token feeds use the same one).
interface IAggregatorV3 {
    function decimals() external view returns (uint8);

    function latestRoundData()
        external
        view
        returns (uint80 roundId, int256 answer, uint256 startedAt, uint256 updatedAt, uint80 answeredInRound);
}
