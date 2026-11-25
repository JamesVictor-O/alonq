// SPDX-License-Identifier: MIT
pragma solidity ^0.8.29;

/// @notice The one way a vault trades: USDG for an allowlisted Stock Token and back. The caller approves
/// exactly the input; the adapter pulls it, swaps, and sends the output back to the CALLER. There is no
/// recipient parameter, so an adapter can't be asked to send a vault's funds anywhere else.
/// The vault still checks its own balance afterwards and never trusts the returned amount alone.
interface ISwapAdapter {
    /// @notice The venue would return less than `minOut`: the pool is outside the follower's price guard.
    /// @param out What the venue would have returned, so the vault can report how far off it was.
    error GuardExceeded(uint256 out);

    /// @notice Spend exactly `usdgIn` USDG on `token`; revert with GuardExceeded below `minOut` tokens.
    function buy(address token, uint256 usdgIn, uint256 minOut) external returns (uint256 tokensOut);

    /// @notice Sell exactly `amountIn` of `token` for USDG; revert with GuardExceeded below `minOut` USDG.
    function sell(address token, uint256 amountIn, uint256 minOut) external returns (uint256 usdgOut);
}
