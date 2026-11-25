// SPDX-License-Identifier: MIT
pragma solidity ^0.8.29;

import { Ownable } from "@openzeppelin/contracts/access/Ownable.sol";
import { IERC20 } from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import { SafeERC20 } from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import { ISwapAdapter } from "./interfaces/ISwapAdapter.sol";
import { IPoolManagerV4, IUnlockCallback } from "./interfaces/IPoolManagerV4.sol";

/// @title UniswapV4Adapter
/// @notice ALONQ's swap adapter for Uniswap v4 on Robinhood Chain. Talks to the PoolManager directly
/// (unlock → swap each hop → settle the input → take the output) rather than through the Universal
/// Router, so there's no router or Permit2 in the path and nothing else holds approvals.
///
/// Each token has a buy path and a sell path (`PoolKey[]`), set by the owner to the deepest pools (on
/// Robinhood Chain NVDA's is USDG → ETH → NVDA). Intermediate currencies net to zero inside the
/// PoolManager and never touch this contract. A bad path can't cost a vault anything beyond the guard:
/// the vault sets `minOut` from the Chainlink price and checks its own balance afterwards.
///
/// The adapter holds nothing between calls: it pulls exactly the input from the caller, returns any
/// unused input, and the PoolManager's take() sends the output straight back to the caller.
contract UniswapV4Adapter is ISwapAdapter, IUnlockCallback, Ownable {
    using SafeERC20 for IERC20;

    IERC20 public immutable USDG;
    mapping(address token => bytes) public buyRoute; // abi.encode(PoolKey[]) USDG → token
    mapping(address token => bytes) public sellRoute; // token → USDG

    event RouteSet(address indexed token, bytes buyRoute, bytes sellRoute);

    // v4-core TickMath bounds: swap with no price limit; `minOut` is the price check.
    uint160 internal constant MIN_SQRT_PRICE_LIMIT = 4_295_128_739 + 1;
    uint160 internal constant MAX_SQRT_PRICE_LIMIT =
        1_461_446_703_485_210_103_287_273_052_203_988_822_378_723_970_342 - 1;

    IPoolManagerV4 public immutable POOL_MANAGER;

    struct Job {
        address payer;
        address tokenIn;
        address tokenOut;
        uint256 amountIn;
        uint256 minOut;
        address recipient;
        IPoolManagerV4.PoolKey[] path;
    }

    error OnlyPoolManager();
    error BadRoute();
    error NativeNotSupported();

    constructor(address owner_, IPoolManagerV4 poolManager, IERC20 usdg) Ownable(owner_) {
        POOL_MANAGER = poolManager;
        USDG = usdg;
    }

    /// @notice The pools a token trades through, each `abi.encode(PoolKey[])`.
    function setRoute(address token, bytes calldata buyRoute_, bytes calldata sellRoute_) external onlyOwner {
        abi.decode(buyRoute_, (IPoolManagerV4.PoolKey[])); // reverts on a malformed route
        abi.decode(sellRoute_, (IPoolManagerV4.PoolKey[]));
        (buyRoute[token], sellRoute[token]) = (buyRoute_, sellRoute_);
        emit RouteSet(token, buyRoute_, sellRoute_);
    }

    /// @inheritdoc ISwapAdapter
    function buy(address token, uint256 usdgIn, uint256 minOut) external returns (uint256 tokensOut) {
        return _swap(address(USDG), token, usdgIn, minOut, buyRoute[token]);
    }

    /// @inheritdoc ISwapAdapter
    function sell(address token, uint256 amountIn, uint256 minOut) external returns (uint256 usdgOut) {
        return _swap(token, address(USDG), amountIn, minOut, sellRoute[token]);
    }

    /// @dev Output always goes to msg.sender (the vault): there's no other recipient.
    function _swap(address tokenIn, address tokenOut, uint256 amountIn, uint256 minOut, bytes memory route)
        internal
        returns (uint256 amountOut)
    {
        if (tokenIn == address(0) || tokenOut == address(0)) revert NativeNotSupported();
        if (route.length == 0) revert BadRoute();
        IPoolManagerV4.PoolKey[] memory path = abi.decode(route, (IPoolManagerV4.PoolKey[]));
        if (path.length == 0 || amountIn == 0 || amountIn > uint256(type(int256).max)) revert BadRoute();

        IERC20(tokenIn).safeTransferFrom(msg.sender, address(this), amountIn);
        bytes memory result = POOL_MANAGER.unlock(
            abi.encode(Job(msg.sender, tokenIn, tokenOut, amountIn, minOut, msg.sender, path))
        );
        uint256 used;
        (amountOut, used) = abi.decode(result, (uint256, uint256));
        if (used < amountIn) IERC20(tokenIn).safeTransfer(msg.sender, amountIn - used); // partial fill refund
    }

    /// @notice Called by the PoolManager inside `unlock`: run every hop, check the output, settle and take.
    function unlockCallback(bytes calldata data) external returns (bytes memory) {
        if (msg.sender != address(POOL_MANAGER)) revert OnlyPoolManager();
        Job memory job = abi.decode(data, (Job));

        address current = job.tokenIn;
        uint256 amount = job.amountIn;
        uint256 used;
        for (uint256 i; i < job.path.length; i++) {
            IPoolManagerV4.PoolKey memory key = job.path[i];
            bool zeroForOne = current == key.currency0;
            if (!zeroForOne && current != key.currency1) revert BadRoute();

            int256 delta = POOL_MANAGER.swap(
                key,
                IPoolManagerV4.SwapParams({
                    zeroForOne: zeroForOne,
                    // casting to 'int256' is safe because amount <= type(int256).max (checked on entry, and
                    // each later hop's amount is a pool output, bounded by int128)
                    // forge-lint: disable-next-line(unsafe-typecast)
                    amountSpecified: -int256(amount),
                    sqrtPriceLimitX96: zeroForOne ? MIN_SQRT_PRICE_LIMIT : MAX_SQRT_PRICE_LIMIT
                }),
                ""
            );
            (int128 d0, int128 d1) = _split(delta);
            (int128 paid, int128 got) = zeroForOne ? (d0, d1) : (d1, d0);
            if (i == 0) used = _abs(paid);
            amount = _abs(got);
            current = zeroForOne ? key.currency1 : key.currency0;
        }
        if (current != job.tokenOut) revert BadRoute();
        if (amount < job.minOut) revert GuardExceeded(amount);

        // Pay the pool exactly what the first hop used, then take the final output to the recipient.
        POOL_MANAGER.sync(job.tokenIn);
        IERC20(job.tokenIn).safeTransfer(address(POOL_MANAGER), used);
        POOL_MANAGER.settle();
        POOL_MANAGER.take(job.tokenOut, job.recipient, amount);
        return abi.encode(amount, used);
    }

    /// @dev BalanceDelta: amount0 in the high 128 bits, amount1 in the low 128 bits.
    function _split(int256 delta) internal pure returns (int128 amount0, int128 amount1) {
        assembly {
            amount0 := sar(128, delta)
            amount1 := signextend(15, delta)
        }
    }

    function _abs(int128 x) internal pure returns (uint256) {
        // casting to 'uint256' is safe because the value is made non-negative first
        // forge-lint: disable-next-line(unsafe-typecast)
        return uint256(int256(x < 0 ? -x : x));
    }
}
