// SPDX-License-Identifier: MIT
pragma solidity ^0.8.29;

import { IERC20 } from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import { SafeERC20 } from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import { AbstractCallback } from "reactive-lib/base/AbstractCallback.sol";
import { IPayable } from "reactive-lib/interfaces/IPayable.sol";
import { MockVenue } from "./MockVenue.sol";

/// @title SpikeReceiver
/// @notice DEV ONLY. The destination half of the Phase 1 loop spike: a stand-in for AlonqExecutor plus
/// one vault. It exposes the same `onLeaderTrade` entry point as AlonqExecutor, so the real
/// AlonqReactive drives it unchanged, and on a leader buy it spends a fixed amount of USDG on the
/// same token. Proving this end to end proves subscription, react(), callback delivery, callback
/// authentication and billing, before the full contracts exist.
contract SpikeReceiver is AbstractCallback {
    using SafeERC20 for IERC20;

    MockVenue public immutable venue;
    IERC20 public immutable usdg;
    /// @notice USDG spent per copied buy.
    uint256 public immutable copyUsdg;

    /// @param tradeId AlonqReactive's trade counter, so origin and destination can be matched.
    /// @param tokensOut Tokens received for this copy (0 for sells: the spike only copies buys).
    event SpikeCopied(
        uint256 indexed tradeId,
        address indexed leader,
        address indexed token,
        bool isBuy,
        uint256 leaderAmount,
        uint256 tokensOut
    );

    constructor(IPayable callbackProxy, address reactiveContract, MockVenue venue_, uint256 copyUsdg_)
        payable
        AbstractCallback(callbackProxy, reactiveContract)
    {
        venue = venue_;
        usdg = venue_.usdg();
        copyUsdg = copyUsdg_;
    }

    /// @notice Same signature as AlonqExecutor.onLeaderTrade. `rc` is overwritten by Reactive with the
    /// address of the reactive contract that requested the callback.
    function onLeaderTrade(
        address rc,
        address leader,
        address token,
        bool isBuy,
        uint256 amount,
        uint256 tradeId,
        uint256, /* cursor */
        uint256 /* planned */
    ) external onlyServiceProvider onlyCallbackSender(rc) {
        uint256 tokensOut;
        if (isBuy) {
            usdg.forceApprove(address(venue), copyUsdg);
            tokensOut = venue.buy(token, copyUsdg);
        }
        emit SpikeCopied(tradeId, leader, token, isBuy, amount, tokensOut);
    }

    /// @notice Same event as AlonqExecutor emits on follow: AlonqReactive only calls back for leaders
    /// with followers, so the spike announces one follower for `leader` after the reactive contract exists.
    event FollowerCountChanged(address indexed leader, uint256 count);

    function announce(address leader) external {
        emit FollowerCountChanged(leader, 1);
    }

    /// @notice Pay any outstanding callback debt from this contract's ETH balance.
    function coverDebt() external {
        _coverDebt();
    }
}
