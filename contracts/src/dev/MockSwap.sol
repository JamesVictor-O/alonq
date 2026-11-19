// SPDX-License-Identifier: MIT
pragma solidity ^0.8.29;

import { IERC20 } from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import { IERC20Metadata } from "@openzeppelin/contracts/token/ERC20/extensions/IERC20Metadata.sol";
import { SafeERC20 } from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import { IAlonqSwap } from "../interfaces/IAlonqSwap.sol";

/// @title MockSwap
/// @notice DEV ONLY. An IAlonqSwap adapter over its own reserves at a settable "pool price" per token,
/// so tests can push the pool away from the Chainlink reference and watch the price band refuse.
contract MockSwap is IAlonqSwap {
    using SafeERC20 for IERC20;

    IERC20 public immutable usdg;
    uint8 internal immutable usdgDecimals;
    /// @notice USDG units per whole token in the "pool".
    mapping(address token => uint256) public poolPrice;
    bool public broken;

    error Broken();

    constructor(IERC20Metadata usdg_) {
        usdg = usdg_;
        usdgDecimals = usdg_.decimals();
    }

    function setPoolPrice(address token, uint256 price) external {
        poolPrice[token] = price;
    }

    function setBroken(bool broken_) external {
        broken = broken_;
    }

    function swapExactIn(
        address tokenIn,
        address tokenOut,
        uint256 amountIn,
        uint256 minOut,
        bytes calldata,
        address recipient
    ) external returns (uint256 out) {
        if (broken) revert Broken();
        if (tokenIn == address(usdg)) {
            out = amountIn * 10 ** IERC20Metadata(tokenOut).decimals() / poolPrice[tokenOut];
        } else {
            out = amountIn * poolPrice[tokenIn] / 10 ** IERC20Metadata(tokenIn).decimals();
        }
        if (out < minOut) revert BandExceeded();
        IERC20(tokenIn).safeTransferFrom(msg.sender, address(this), amountIn);
        IERC20(tokenOut).safeTransfer(recipient, out);
    }
}
