// SPDX-License-Identifier: MIT
pragma solidity ^0.8.29;

import { IERC20 } from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import { SafeERC20 } from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";

/// @title MockVenue
/// @notice DEV ONLY. A fixed-price "pool" for the Phase 1 loop spike. Buying sends tokens from this
/// contract to the buyer, so a leader's buy emits `Transfer(venue → leader)` on the token, exactly
/// the pattern AlonqReactive watches. Selling is the mirror image.
/// @dev Not a Uniswap pool: the spike proves the Reactive loop, not routing. Real pools come in
/// Phase 2 (swap adapter) and in the fork tests.
contract MockVenue {
    using SafeERC20 for IERC20;

    IERC20 public immutable usdg;
    /// @notice USDG units per 1 whole token (10 ** token decimals units), per token.
    mapping(address token => uint256) public price;

    event Bought(address indexed buyer, address indexed token, uint256 usdgIn, uint256 tokensOut);
    event Sold(address indexed seller, address indexed token, uint256 tokensIn, uint256 usdgOut);
    /// @notice Uniswap v4 PoolManager's Swap, so the copy engine sees this venue's trades as it sees real ones: the
    /// swapper's deltas, currency0 = USDG, currency1 = the token (pool id = `poolId(token)`).
    event Swap(
        bytes32 indexed id,
        address indexed sender,
        int128 amount0,
        int128 amount1,
        uint160 sqrtPriceX96,
        uint128 liquidity,
        int24 tick,
        uint24 fee
    );

    error NoPrice();

    constructor(IERC20 usdg_) {
        usdg = usdg_;
    }

    function setPrice(address token, uint256 usdgPerToken) external {
        price[token] = usdgPerToken;
    }

    function quoteBuy(address token, uint256 usdgIn) public view returns (uint256) {
        uint256 p = price[token];
        if (p == 0) revert NoPrice();
        return usdgIn * 1e18 / p;
    }

    /// @notice Pay `usdgIn` USDG, receive tokens from the venue's reserve. Assumes 18-decimal tokens.
    function poolId(address token) public pure returns (bytes32) {
        return keccak256(abi.encode(token));
    }

    function buy(address token, uint256 usdgIn) external returns (uint256 tokensOut) {
        tokensOut = quoteBuy(token, usdgIn);
        // forge-lint: disable-next-line(unsafe-typecast)
        emit Swap(poolId(token), msg.sender, -int128(int256(usdgIn)), int128(int256(tokensOut)), 0, 0, 0, 0);
        usdg.safeTransferFrom(msg.sender, address(this), usdgIn);
        IERC20(token).safeTransfer(msg.sender, tokensOut);
        emit Bought(msg.sender, token, usdgIn, tokensOut);
    }

    /// @notice Send `tokensIn` tokens to the venue, receive USDG from its reserve.
    function sell(address token, uint256 tokensIn) external returns (uint256 usdgOut) {
        uint256 p = price[token];
        if (p == 0) revert NoPrice();
        usdgOut = tokensIn * p / 1e18;
        // forge-lint: disable-next-line(unsafe-typecast)
        emit Swap(poolId(token), msg.sender, int128(int256(usdgOut)), -int128(int256(tokensIn)), 0, 0, 0, 0);
        IERC20(token).safeTransferFrom(msg.sender, address(this), tokensIn);
        usdg.safeTransfer(msg.sender, usdgOut);
        emit Sold(msg.sender, token, tokensIn, usdgOut);
    }
}
