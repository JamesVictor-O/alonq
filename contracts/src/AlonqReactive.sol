// SPDX-License-Identifier: MIT
pragma solidity ^0.8.29;

import { AbstractReactive } from "reactive-lib/base/AbstractReactive.sol";
import { ISystemContract } from "reactive-lib/interfaces/ISystemContract.sol";

/// @title AlonqReactive
/// @notice Lives on Reactive Network. Watches leaders' Stock Token transfers on the origin chain and
/// asks for a callback to the AlonqExecutor when a transfer is a trade (to or from a known venue).
contract AlonqReactive is AbstractReactive {
    uint256 internal constant TRANSFER_TOPIC = uint256(keccak256("Transfer(address,address,uint256)"));
    uint256 internal constant BATCH_PENDING_TOPIC = uint256(keccak256("BatchPending(uint256,address,uint256)"));

    uint64 public constant CALLBACK_GAS = 2_500_000;
    uint256 public constant COOLDOWN = 3; // seconds between copied trades per leader

    uint256 public immutable originChainId;
    address public immutable executor;
    address public immutable owner;

    mapping(address => bool) public isLeader;
    mapping(address => bool) public isVenue; // Uniswap pools, v4 PoolManager, Universal Router
    mapping(address => uint256) public lastCopied;
    address[] public tokens;
    uint256 public tradeId;

    event TradeDetected(uint256 indexed tradeId, address indexed leader, address indexed token, bool isBuy, uint256 amount);

    error NotOwner();

    constructor(uint256 originChainId_, address executor_, address[] memory tokens_, address[] memory venues_)
        payable
    {
        (originChainId, executor, owner, tokens) = (originChainId_, executor_, msg.sender, tokens_);
        for (uint256 i; i < venues_.length; i++) {
            isVenue[venues_[i]] = true;
        }
        // Self-continuation: the executor asks for the next batch when a leader has many followers.
        SYSTEM.subscribe(originChainId_, executor_, BATCH_PENDING_TOPIC, REACTIVE_IGNORE, REACTIVE_IGNORE, REACTIVE_IGNORE);
    }

    /// @notice Start watching a leader: one filtered subscription per token per direction.
    /// @dev Open question for week one: can this run from inside react() on Omni (LeaderListed events)?
    function addLeader(address leader) external {
        if (msg.sender != owner) revert NotOwner();
        isLeader[leader] = true;
        uint256 l = uint256(uint160(leader));
        for (uint256 i; i < tokens.length; i++) {
            SYSTEM.subscribe(originChainId, tokens[i], TRANSFER_TOPIC, REACTIVE_IGNORE, l, REACTIVE_IGNORE); // buys
            SYSTEM.subscribe(originChainId, tokens[i], TRANSFER_TOPIC, l, REACTIVE_IGNORE, REACTIVE_IGNORE); // sells
        }
    }

    function react(LogRecord calldata log_) external onlySystem {
        if (log_.topic0 == TRANSFER_TOPIC) {
            address from = address(uint160(log_.topic1));
            address to = address(uint160(log_.topic2));
            bool isBuy = isLeader[to] && isVenue[from];
            bool isSell = isLeader[from] && isVenue[to];
            if (!isBuy && !isSell) return; // gifts and wallet moves are not trades

            address leader = isBuy ? to : from;
            if (block.timestamp - lastCopied[leader] < COOLDOWN) return;
            lastCopied[leader] = block.timestamp;

            uint256 amount = abi.decode(log_.data, (uint256));
            uint256 id = ++tradeId;
            emit TradeDetected(id, leader, log_.contractAddress, isBuy, amount);
            _callback(abi.encodeWithSignature(
                "onLeaderTrade(address,address,address,bool,uint256,uint256,uint256)",
                address(0), leader, log_.contractAddress, isBuy, amount, id, 0
            ));
        } else if (log_.topic0 == BATCH_PENDING_TOPIC) {
            // TODO(core): re-send the same trade with the next cursor (needs the trade details stored by id).
        }
    }

    function _callback(bytes memory payload) internal {
        SYSTEM.requestCallbackV_1_0(
            ISystemContract.CallbackConfiguration_V_1_0({
                chainId: originChainId, recipient: executor, gasLimit: CALLBACK_GAS, payload: payload
            })
        );
    }
}
