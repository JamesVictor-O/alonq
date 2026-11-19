// SPDX-License-Identifier: MIT
pragma solidity ^0.8.29;

/// @notice The minimal Uniswap v4 PoolManager surface ALONQ uses (v4-core). Currency and IHooks are
/// address types in v4-core and BalanceDelta is an int256 (amount0 in the high 128 bits, amount1 in the
/// low 128), so the ABI below matches.
interface IPoolManagerV4 {
    struct PoolKey {
        address currency0; // the lower address; address(0) is native ETH
        address currency1;
        uint24 fee;
        int24 tickSpacing;
        address hooks;
    }

    struct SwapParams {
        bool zeroForOne;
        int256 amountSpecified; // negative = exact input
        uint160 sqrtPriceLimitX96;
    }

    function unlock(bytes calldata data) external returns (bytes memory);

    function swap(PoolKey memory key, SwapParams memory params, bytes calldata hookData)
        external
        returns (int256 delta);

    function sync(address currency) external;

    function settle() external payable returns (uint256 paid);

    function take(address currency, address to, uint256 amount) external;
}

interface IUnlockCallback {
    function unlockCallback(bytes calldata data) external returns (bytes memory);
}
