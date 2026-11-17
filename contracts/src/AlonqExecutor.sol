// SPDX-License-Identifier: MIT
pragma solidity ^0.8.29;

import { AbstractCallback } from "reactive-lib/base/AbstractCallback.sol";
import { IPayable } from "reactive-lib/interfaces/IPayable.sol";
import { AlonqVault } from "./AlonqVault.sol";

/// @title AlonqExecutor
/// @notice The only contract that receives ALONQ callbacks on Robinhood Chain. It authenticates the
/// callback, then walks a batch of follower vaults for the leader that traded.
/// @dev Callbacks are billed to this contract in ETH, so it keeps a small ETH balance.
contract AlonqExecutor is AbstractCallback {
    uint256 public constant BATCH = 8;

    address public immutable factory;
    mapping(address leader => AlonqVault[]) internal followers;

    event BatchPending(uint256 indexed tradeId, address indexed leader, uint256 nextCursor);
    event TradeProcessed(uint256 indexed tradeId, address indexed leader, uint256 processed);

    error OnlyFactory();

    /// @param callbackProxy Reactive callback proxy on this chain (Robinhood: 0x476F…3585).
    /// @param reactiveContract The AlonqReactive contract on Reactive Network.
    constructor(IPayable callbackProxy, address reactiveContract, address factory_)
        payable
        AbstractCallback(callbackProxy, reactiveContract)
    {
        factory = factory_;
    }

    function register(address leader, AlonqVault vault) external {
        if (msg.sender != factory) revert OnlyFactory();
        followers[leader].push(vault);
    }

    /// @notice Callback entry point. `rc` is overwritten by Reactive with the sending contract's address.
    function onLeaderTrade(
        address rc,
        address leader,
        address token,
        bool isBuy,
        uint256 amount,
        uint256 tradeId,
        uint256 cursor
    ) external onlyServiceProvider onlyCallbackSender(rc) {
        AlonqVault[] storage list = followers[leader];
        uint256 end = cursor + BATCH < list.length ? cursor + BATCH : list.length;

        // TODO(core): value the trade with the registry price (buys) or compute the sold fraction (sells).
        for (uint256 i = cursor; i < end; i++) {
            if (isBuy) {
                try list[i].copyBuy(token, amount, tradeId) { } catch { }
            } else {
                try list[i].copySell(token, amount, tradeId) { } catch { }
            }
        }

        if (end < list.length) emit BatchPending(tradeId, leader, end);
        emit TradeProcessed(tradeId, leader, end - cursor);
    }

    function followerCount(address leader) external view returns (uint256) {
        return followers[leader].length;
    }
}
