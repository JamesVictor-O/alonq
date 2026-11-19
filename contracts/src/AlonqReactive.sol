// SPDX-License-Identifier: MIT
pragma solidity ^0.8.29;

import { AbstractReactive } from "reactive-lib/base/AbstractReactive.sol";
import { ISystemContract } from "reactive-lib/interfaces/ISystemContract.sol";

/// @title AlonqReactive
/// @notice Lives on Reactive Network. Watches leaders' Stock Token transfers on Robinhood Chain and, when
/// a transfer is a trade (to or from a known venue), calls back into AlonqExecutor: one callback per
/// batch of followers, all in parallel, so every follower is copied in about the same time.
/// It also follows the leader registry (listing adds subscriptions, delisting removes them), keeps a
/// follower count per leader from the executor, continues oversized batches, and drives the stop-loss
/// sweep from Reactive's cron.
contract AlonqReactive is AbstractReactive {
    uint256 internal constant TRANSFER_TOPIC = uint256(keccak256("Transfer(address,address,uint256)"));
    uint256 internal constant BATCH_PENDING_TOPIC =
        uint256(keccak256("BatchPending(uint256,address,uint256)"));
    uint256 internal constant SWEEP_PENDING_TOPIC = uint256(keccak256("SweepPending(uint256)"));
    uint256 internal constant FOLLOWER_COUNT_TOPIC =
        uint256(keccak256("FollowerCountChanged(address,uint256)"));
    uint256 internal constant LEADER_LISTED_TOPIC = uint256(keccak256("LeaderListed(address,uint16)"));
    uint256 internal constant LEADER_DELISTED_TOPIC = uint256(keccak256("LeaderDelisted(address)"));

    string internal constant ON_TRADE =
        "onLeaderTrade(address,address,address,bool,uint256,uint256,uint256,uint256)";
    string internal constant ON_SWEEP = "onCronSweep(address,uint256)";

    /// @notice Followers per callback. Must match AlonqExecutor.BATCH.
    uint256 public constant BATCH = 8;
    /// @notice Most parallel callbacks one react() requests; beyond that, BatchPending continues.
    uint256 public constant MAX_FANOUT = 8;
    /// @notice Gas for a trade callback: BATCH vaults at AlonqExecutor.VAULT_GAS each, plus overhead.
    uint64 public constant TRADE_CALLBACK_GAS = 3_200_000;
    uint64 public constant SWEEP_CALLBACK_GAS = 6_000_000;
    /// @notice Seconds between copied trades per leader (anti-spam; PRD §12).
    uint256 public constant COOLDOWN = 3;

    struct Trade {
        address leader;
        address token;
        bool isBuy;
        uint256 amount;
    }

    uint256 public immutable ORIGIN_CHAIN_ID; // Robinhood Chain: origin and destination
    address public immutable EXECUTOR;
    address public immutable LEADER_REGISTRY;
    address public immutable OWNER;

    mapping(address => bool) public isLeader;
    mapping(address => bool) public isVenue; // Uniswap PoolManager, routers, RFQ settlers
    mapping(address => uint256) public lastCopied;
    mapping(address => uint256) public followerCount;
    mapping(uint256 => Trade) public trades;
    address[] public tokens;
    address[] internal leaderList;
    uint256 public tradeId;

    event TradeDetected(
        uint256 indexed tradeId, address indexed leader, address indexed token, bool isBuy, uint256 amount
    );
    event LeaderAdded(address indexed leader);
    event LeaderRemoved(address indexed leader);
    event VenueSet(address indexed venue, bool allowed);

    error NotOwner();

    modifier onlyOwner() {
        _onlyOwner();
        _;
    }

    /// @param cronSource Reactive's cron emitter (legacy system contract), or address(0) for no stop-loss sweep.
    /// @param cronTopic topic0 of the cron event to use (e.g. Cron1000, about every 17 minutes).
    constructor(
        uint256 originChainId,
        address executor,
        address leaderRegistry,
        address[] memory tokens_,
        address[] memory venues_,
        address cronSource,
        uint256 cronTopic
    ) payable {
        (ORIGIN_CHAIN_ID, EXECUTOR, LEADER_REGISTRY, OWNER) =
            (originChainId, executor, leaderRegistry, msg.sender);
        tokens = tokens_;
        for (uint256 i; i < venues_.length; i++) {
            isVenue[venues_[i]] = true;
            emit VenueSet(venues_[i], true);
        }
        _sub(executor, BATCH_PENDING_TOPIC);
        _sub(executor, SWEEP_PENDING_TOPIC);
        _sub(executor, FOLLOWER_COUNT_TOPIC);
        if (leaderRegistry != address(0)) {
            _sub(leaderRegistry, LEADER_LISTED_TOPIC);
            _sub(leaderRegistry, LEADER_DELISTED_TOPIC);
        }
        if (cronSource != address(0)) {
            SYSTEM.subscribe(
                block.chainid, cronSource, cronTopic, REACTIVE_IGNORE, REACTIVE_IGNORE, REACTIVE_IGNORE
            );
        }
    }

    // ============================================================================================ react

    function react(LogRecord calldata log_) external onlySystem {
        uint256 t0 = log_.topic0;
        if (t0 == TRANSFER_TOPIC) {
            _onTransfer(log_);
        } else if (log_.contractAddress == EXECUTOR) {
            if (t0 == FOLLOWER_COUNT_TOPIC) {
                followerCount[address(uint160(log_.topic1))] = abi.decode(log_.data, (uint256));
            } else if (t0 == BATCH_PENDING_TOPIC) {
                uint256 nextCursor = abi.decode(log_.data, (uint256));
                _requestTrade(log_.topic1, trades[log_.topic1], nextCursor, nextCursor + BATCH);
            } else if (t0 == SWEEP_PENDING_TOPIC) {
                _callback(
                    abi.encodeWithSignature(ON_SWEEP, address(0), abi.decode(log_.data, (uint256))),
                    SWEEP_CALLBACK_GAS
                );
            }
        } else if (log_.contractAddress == LEADER_REGISTRY) {
            address leader = address(uint160(log_.topic1));
            if (t0 == LEADER_LISTED_TOPIC) _addLeader(leader);
            else if (t0 == LEADER_DELISTED_TOPIC) _removeLeader(leader);
        } else {
            // Cron tick: start a stop-loss sweep from the first vault.
            _callback(abi.encodeWithSignature(ON_SWEEP, address(0), uint256(0)), SWEEP_CALLBACK_GAS);
        }
    }

    function _onTransfer(LogRecord calldata log_) internal {
        address from = address(uint160(log_.topic1));
        address to = address(uint160(log_.topic2));
        bool isBuy = isLeader[to] && isVenue[from];
        bool isSell = isLeader[from] && isVenue[to];
        if (!isBuy && !isSell) return; // gifts and wallet moves are not trades

        address leader = isBuy ? to : from;
        if (block.timestamp - lastCopied[leader] < COOLDOWN) return;
        lastCopied[leader] = block.timestamp;

        uint256 count = followerCount[leader];
        if (count == 0) return; // nobody to copy for: don't pay for a callback

        uint256 id = ++tradeId;
        Trade memory trade = Trade(leader, log_.contractAddress, isBuy, abi.decode(log_.data, (uint256)));
        trades[id] = trade;
        emit TradeDetected(id, leader, trade.token, isBuy, trade.amount);

        // One callback per batch, all requested now, so the last follower isn't a round trip behind.
        uint256 batches = (count + BATCH - 1) / BATCH;
        if (batches > MAX_FANOUT) batches = MAX_FANOUT;
        uint256 planned = batches * BATCH;
        for (uint256 b; b < batches; b++) {
            _requestTrade(id, trade, b * BATCH, planned);
        }
    }

    function _requestTrade(uint256 id, Trade memory t, uint256 cursor, uint256 planned) internal {
        _callback(
            abi.encodeWithSignature(
                ON_TRADE, address(0), t.leader, t.token, t.isBuy, t.amount, id, cursor, planned
            ),
            TRADE_CALLBACK_GAS
        );
    }

    function _callback(bytes memory payload, uint64 gasLimit) internal {
        SYSTEM.requestCallbackV_1_0(
            ISystemContract.CallbackConfiguration_V_1_0({
                chainId: ORIGIN_CHAIN_ID, recipient: EXECUTOR, gasLimit: gasLimit, payload: payload
            })
        );
    }

    // ========================================================================================== leaders

    function _addLeader(address leader) internal {
        if (isLeader[leader]) return;
        isLeader[leader] = true;
        leaderList.push(leader);
        for (uint256 i; i < tokens.length; i++) {
            _subLeader(tokens[i], leader, true);
        }
        emit LeaderAdded(leader);
    }

    function _removeLeader(address leader) internal {
        if (!isLeader[leader]) return;
        isLeader[leader] = false;
        for (uint256 i; i < leaderList.length; i++) {
            if (leaderList[i] == leader) {
                leaderList[i] = leaderList[leaderList.length - 1];
                leaderList.pop();
                break;
            }
        }
        for (uint256 i; i < tokens.length; i++) {
            _subLeader(tokens[i], leader, false);
        }
        emit LeaderRemoved(leader);
    }

    /// @dev Buys: Transfer(*, leader). Sells: Transfer(leader, *). unsubscribe must mirror subscribe exactly.
    function _subLeader(address token, address leader, bool on) internal {
        uint256 l = uint256(uint160(leader));
        if (on) {
            SYSTEM.subscribe(ORIGIN_CHAIN_ID, token, TRANSFER_TOPIC, REACTIVE_IGNORE, l, REACTIVE_IGNORE);
            SYSTEM.subscribe(ORIGIN_CHAIN_ID, token, TRANSFER_TOPIC, l, REACTIVE_IGNORE, REACTIVE_IGNORE);
        } else {
            SYSTEM.unsubscribe(ORIGIN_CHAIN_ID, token, TRANSFER_TOPIC, REACTIVE_IGNORE, l, REACTIVE_IGNORE);
            SYSTEM.unsubscribe(ORIGIN_CHAIN_ID, token, TRANSFER_TOPIC, l, REACTIVE_IGNORE, REACTIVE_IGNORE);
        }
    }

    function _sub(address emitter, uint256 topic0) internal {
        SYSTEM.subscribe(ORIGIN_CHAIN_ID, emitter, topic0, REACTIVE_IGNORE, REACTIVE_IGNORE, REACTIVE_IGNORE);
    }

    // ============================================================================================ owner

    /// @notice Manual fallback for adding a leader (normally driven by LeaderListed).
    function addLeader(address leader) external onlyOwner {
        _addLeader(leader);
    }

    function removeLeader(address leader) external onlyOwner {
        _removeLeader(leader);
    }

    function setVenue(address venue, bool allowed) external onlyOwner {
        isVenue[venue] = allowed;
        emit VenueSet(venue, allowed);
    }

    /// @notice Start watching a newly activated token for every current leader.
    function addToken(address token) external onlyOwner {
        tokens.push(token);
        for (uint256 i; i < leaderList.length; i++) {
            _subLeader(token, leaderList[i], true);
        }
    }

    /// @notice Pay any outstanding debt to the system contract from this contract's REACT balance.
    function coverDebt() external {
        _coverDebt();
    }

    /// @notice Return spare REACT (the operator's fee balance; no user funds live here).
    function withdrawFees(address payable to, uint256 amount) external onlyOwner {
        _pay(to, amount);
    }

    function leaders() external view returns (address[] memory) {
        return leaderList;
    }

    function _onlyOwner() internal view {
        if (msg.sender != OWNER) revert NotOwner();
    }
}
