// SPDX-License-Identifier: MIT
pragma solidity ^0.8.29;

/// @notice The one way a vault trades. Implementations route to a specific venue (Uniswap v4 on
/// Robinhood Chain; a mock in tests). The vault approves exactly `amountIn`, the adapter pulls it,
/// swaps, and sends the output to `recipient`. The vault still checks its own balance afterwards and
/// never trusts the returned amount alone.
interface IAlonqSwap {
    /// @notice The venue's output was below `minOut`: the pool was outside the follower's price band.
    error BandExceeded();

    /// @param route Venue-specific path data, stored per token in the TokenRegistry.
    function swapExactIn(
        address tokenIn,
        address tokenOut,
        uint256 amountIn,
        uint256 minOut,
        bytes calldata route,
        address recipient
    ) external returns (uint256 amountOut);
}
