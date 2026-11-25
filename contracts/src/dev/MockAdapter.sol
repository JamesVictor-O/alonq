// SPDX-License-Identifier: MIT
pragma solidity ^0.8.29;

import { IERC20 } from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import { IERC20Metadata } from "@openzeppelin/contracts/token/ERC20/extensions/IERC20Metadata.sol";
import { SafeERC20 } from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import { ISwapAdapter } from "../interfaces/ISwapAdapter.sol";

/// @title MockAdapter
/// @notice DEV ONLY. An ISwapAdapter over its own reserves at a settable "pool price" per token, so tests
/// and demos can push the pool away from the Chainlink reference and watch the price guard refuse.
contract MockAdapter is ISwapAdapter {
    using SafeERC20 for IERC20;

    IERC20 public immutable usdg;
    /// @notice USDG units per whole token in the "pool".
    mapping(address token => uint256) public poolPrice;
    bool public broken;

    error Broken();

    constructor(IERC20 usdg_) {
        usdg = usdg_;
    }

    function setPoolPrice(address token, uint256 price) external {
        poolPrice[token] = price;
    }

    function setBroken(bool broken_) external {
        broken = broken_;
    }

    function buy(address token, uint256 usdgIn, uint256 minOut) external returns (uint256 out) {
        if (broken) revert Broken();
        out = usdgIn * 10 ** IERC20Metadata(token).decimals() / poolPrice[token];
        if (out < minOut) revert GuardExceeded(out);
        usdg.safeTransferFrom(msg.sender, address(this), usdgIn);
        IERC20(token).safeTransfer(msg.sender, out);
    }

    function sell(address token, uint256 amountIn, uint256 minOut) external returns (uint256 out) {
        if (broken) revert Broken();
        out = amountIn * poolPrice[token] / 10 ** IERC20Metadata(token).decimals();
        if (out < minOut) revert GuardExceeded(out);
        IERC20(token).safeTransferFrom(msg.sender, address(this), amountIn);
        usdg.safeTransfer(msg.sender, out);
    }
}
