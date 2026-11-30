// SPDX-License-Identifier: MIT
pragma solidity ^0.8.29;

import { AbstractReactive } from "reactive-lib/base/AbstractReactive.sol";
import { AbstractPayer } from "reactive-lib/base/AbstractPayer.sol";
import { IPayer } from "reactive-lib/interfaces/IPayer.sol";
import { ISystemContract } from "reactive-lib/interfaces/ISystemContract.sol";
import { LeaderTrade } from "./libraries/AlonqTypes.sol";
import { AlonqGas } from "./libraries/AlonqGas.sol";

/// @title AlonqReactive
/// @notice Lives on Reactive Network. For every leader with at least one follower it holds exactly two
/// subscriptions on the origin chain: ERC-20 Transfer from ANY contract with the leader as sender (topic1)
/// or as receiver (topic2). In react() it keeps only allowlisted Stock Tokens and classifies by counterparty:
/// tokens arriving FROM an allowlisted venue are a BUY, tokens sent TO one are a SELL, anything else is a
/// plain transfer (logged, never copied). Every transfer also updates its record of the leader's position, so
/// a sell's fraction is fixed at detection (see `positionOf`). A trade fans out as parallel callbacks to AlonqExecutor, one per
/// batch of followers, each sized for its batch.
/// @dev Any debt on this contract (REACT) or on the executor (destination ETH) stops execution: see
/// `funding()` and scripts/check-reactive-funding.ts.
contract AlonqReactive is AbstractReactive {
    uint256 internal constant TRANSFER_TOPIC = uint256(keccak256("Transfer(address,address,uint256)"));
    uint256 internal constant BATCH_PENDING_TOPIC =
        uint256(keccak256("BatchPending(uint256,address,uint256)"));
    uint256 internal constant SWEEP_PENDING_TOPIC = uint256(keccak256("SweepPending(uint256)"));
    uint256 internal constant FOLLOWER_COUNT_TOPIC =
        uint256(keccak256("FollowerCountChanged(address,uint256)"));
    uint256 internal constant LEADER_POSITION_TOPIC =
        uint256(keccak256("LeaderPosition(address,address,uint256)"));
    uint256 internal constant WAD = 1e18;

    string internal constant ON_TRADE =
        "onLeaderTrade(address,(uint256,address,address,bool,uint256,bytes32,uint256,uint256,uint256),uint256,uint256,uint256)";
    string internal constant ON_SWEEP = "onCronSweep(address,uint256)";

    /// @notice Most parallel callbacks one react() requests (keeps react() under Reactive's 900k gas cap);
    /// beyond that, BatchPending continues.
    uint256 public constant MAX_FANOUT = 8;
    /// @notice Most followers per copy callback, and the deploy default (AlonqGas.MAX_COPY_BATCH): the largest
    /// callback whose gas has been verified. setBatchSize can lower it, never raise it past this.
    uint256 public constant MAX_BATCH = AlonqGas.MAX_COPY_BATCH;
    /// @notice Reactive's minimum callback gas.
    uint64 public constant MIN_CALLBACK_GAS = 100_000;
    /// @notice Per vault: AlonqExecutor.VAULT_GAS, from the same AlonqGas constant so they can't drift. Per
    /// callback: the callback proxy's withholding (130k on Robinhood Chain), the executor's authentication,
    /// valuation and events, and the 1/64 each vault call keeps back. A full batch of 4 requests 6.35M gas.
    uint64 public constant VAULT_GAS = uint64(AlonqGas.COPY_VAULT_GAS);
    uint64 public constant CALLBACK_OVERHEAD = uint64(AlonqGas.COPY_CALLBACK_OVERHEAD);
    /// @notice One sweep callback: AlonqExecutor.SWEEP_BATCH (4) vaults × SWEEP_VAULT_GAS (1.5M), plus the callback
    /// proxy's withholding (130k on Robinhood Chain) and the executor's loop (test/MaintainGas.t.sol checks it).
    uint64 public constant SWEEP_CALLBACK_GAS = uint64(AlonqGas.SWEEP_CALLBACK_GAS);

    uint256 public immutable ORIGIN_CHAIN_ID; // the leaders' chain, also where the vaults live
    address public immutable EXECUTOR;
    address public immutable OWNER;

    /// @notice Followers per callback (default 10).
    uint256 public batchSize;
    mapping(address => bool) public isToken; // official Stock Tokens
    mapping(address => bool) public isVenue; // Uniswap v4 PoolManager, Universal Router, v3 pools, Rialto
    address[] internal tokenList;
    address[] internal venueList;
    mapping(address => uint256) public followerCount;
    mapping(uint256 => LeaderTrade) internal trades;
    uint256 public tradeId;

    /// @dev A leader's balance of one Stock Token as this contract has followed it. Entries written before
    /// the leader's current subscription (an older epoch) count as zero.
    struct Position {
        uint192 amount;
        uint64 epoch;
    }

    /// @notice Bumped each time a leader gets a first follower (and is subscribed again).
    mapping(address leader => uint64) public epochOf;
    mapping(address leader => mapping(address token => Position)) internal _positions;

    event TradeDetected(
        uint256 indexed tradeId,
        address indexed leader,
        address indexed token,
        bool isBuy,
        uint256 amount,
        bytes32 originTx,
        uint256 originBlock,
        uint256 fraction
    );
    /// @notice The executor's snapshot of a leader's balance replaced this contract's record of it.
    event PositionSet(address indexed leader, address indexed token, uint256 amount);
    /// @notice A leader's Stock Token moved without a venue on the other side: shown, never copied.
    event TransferIgnored(
        address indexed leader,
        address indexed token,
        address indexed counterparty,
        uint256 amount,
        bool received,
        bytes32 originTx
    );
    event LeaderSubscribed(address indexed leader);
    event LeaderUnsubscribed(address indexed leader);
    event TokenSet(address indexed token, bool allowed);
    event VenueSet(address indexed venue, bool allowed);
    event BatchSizeSet(uint256 batchSize);
    event Funded(address indexed from, uint256 amount, uint256 balance);
    event DebtCovered(uint256 amount, uint256 balance);

    error NotOwner();
    error InvalidBatch();

    modifier onlyOwner() {
        if (msg.sender != OWNER) revert NotOwner();
        _;
    }

    /// @param cronSource Reactive's cron emitter, or address(0) for no scheduled stop-loss sweep.
    /// @param cronTopic topic0 of the cron event to use (e.g. Cron10000, about every 3 hours).
    constructor(
        uint256 originChainId,
        address executor,
        address[] memory tokens_,
        address[] memory venues_,
        uint256 batchSize_,
        address cronSource,
        uint256 cronTopic
    ) payable {
        (ORIGIN_CHAIN_ID, EXECUTOR, OWNER) = (originChainId, executor, msg.sender);
        _setBatch(batchSize_);
        for (uint256 i; i < tokens_.length; i++) {
            _setToken(tokens_[i], true);
        }
        for (uint256 i; i < venues_.length; i++) {
            _setVenue(venues_[i], true);
        }
        _sub(executor, BATCH_PENDING_TOPIC);
        _sub(executor, SWEEP_PENDING_TOPIC);
        _sub(executor, FOLLOWER_COUNT_TOPIC);
        _sub(executor, LEADER_POSITION_TOPIC);
        if (cronSource != address(0)) {
            SYSTEM.subscribe(
                block.chainid, cronSource, cronTopic, REACTIVE_IGNORE, REACTIVE_IGNORE, REACTIVE_IGNORE
            );
        }
        if (msg.value > 0) emit Funded(msg.sender, msg.value, msg.value);
    }

    receive() external payable override(AbstractPayer, IPayer) {
        emit Funded(msg.sender, msg.value, address(this).balance);
    }

    // ============================================================================================ react

    function react(LogRecord calldata log_) external onlySystem {
        uint256 t0 = log_.topic0;
        if (t0 == TRANSFER_TOPIC && log_.chainId == ORIGIN_CHAIN_ID && log_.contractAddress != EXECUTOR) {
            _onTransfer(log_);
        } else if (log_.contractAddress == EXECUTOR) {
            if (t0 == FOLLOWER_COUNT_TOPIC) {
                _onFollowers(address(uint160(log_.topic1)), abi.decode(log_.data, (uint256)));
            } else if (t0 == LEADER_POSITION_TOPIC) {
                _setPosition(
                    address(uint160(log_.topic1)),
                    address(uint160(log_.topic2)),
                    abi.decode(log_.data, (uint256))
                );
            } else if (t0 == BATCH_PENDING_TOPIC) {
                uint256 next = abi.decode(log_.data, (uint256));
                LeaderTrade memory t = trades[log_.topic1];
                _requestTrade(t, next, next + batchSize, followerCount[t.leader]);
            } else if (t0 == SWEEP_PENDING_TOPIC) {
                _callback(
                    abi.encodeWithSignature(ON_SWEEP, address(0), abi.decode(log_.data, (uint256))),
                    SWEEP_CALLBACK_GAS
                );
            }
        } else {
            // Cron tick: start a stop-loss sweep from the first vault.
            _callback(abi.encodeWithSignature(ON_SWEEP, address(0), uint256(0)), SWEEP_CALLBACK_GAS);
        }
    }

    /// @notice BUY, SELL or plain transfer, from the counterparty. Pure: exposed for tests and tools.
    /// @return kind 1 = buy, 2 = sell, 3 = transfer, 0 = not about a followed leader.
    function classify(address token, address from, address to)
        public
        view
        returns (uint8 kind, address leader, address counterparty)
    {
        if (!isToken[token]) return (0, address(0), address(0));
        bool toLeader = followerCount[to] > 0;
        bool fromLeader = followerCount[from] > 0;
        if (toLeader && !fromLeader) return (isVenue[from] ? 1 : 3, to, from);
        if (fromLeader && !toLeader) return (isVenue[to] ? 2 : 3, from, to);
        if (toLeader && fromLeader) return (3, to, from); // leader to leader: a transfer
        return (0, address(0), address(0));
    }

    function _onTransfer(LogRecord calldata log_) internal {
        address token = log_.contractAddress;
        address from = address(uint160(log_.topic1));
        address to = address(uint160(log_.topic2));
        (uint8 kind, address leader, address counterparty) = classify(token, from, to);
        if (kind == 0) return;
        uint256 amount = abi.decode(log_.data, (uint256));

        // The fraction a sell takes is fixed here, against the position just before it. Reading the
        // leader's balance when the callback runs instead would count every later move (another sell, a
        // buy-back, a wallet move) as part of this one, and batches that run at different times would
        // disagree. Unknown (the record is short of the amount): 0, and the executor falls back.
        uint256 fraction;
        if (kind == 2) {
            uint256 before = positionOf(from, token);
            if (amount > 0 && before >= amount) fraction = amount * WAD / before;
        }
        if (followerCount[from] > 0) _move(from, token, amount, false);
        if (followerCount[to] > 0) _move(to, token, amount, true);

        if (kind == 3) {
            emit TransferIgnored(leader, token, counterparty, amount, leader == to, bytes32(log_.txHash));
            return;
        }
        _trade(
            LeaderTrade({
                tradeId: ++tradeId,
                leader: leader,
                token: token,
                isBuy: kind == 1,
                amount: amount,
                originTx: bytes32(log_.txHash),
                originBlock: log_.blockNumber,
                fraction: fraction,
                originLogIndex: log_.logIndex
            })
        );
    }

    /// @dev Apply one transfer to a leader's recorded position (never below zero).
    function _move(address leader, address token, uint256 amount, bool received) internal {
        uint256 cur = positionOf(leader, token);
        uint256 next = received ? cur + amount : (cur > amount ? cur - amount : 0);
        _write(leader, token, next);
    }

    /// @dev The executor's snapshot replaces the record. Logs arrive in chain order, so a snapshot already
    /// includes every transfer before it and none after it.
    function _setPosition(address leader, address token, uint256 amount) internal {
        if (followerCount[leader] == 0) return;
        _write(leader, token, amount);
        emit PositionSet(leader, token, amount);
    }

    function _write(address leader, address token, uint256 amount) internal {
        if (amount > type(uint192).max) amount = type(uint192).max;
        // casting to 'uint192' is safe because of the clamp above
        // forge-lint: disable-next-line(unsafe-typecast)
        _positions[leader][token] = Position(uint192(amount), epochOf[leader]);
    }

    /// @dev Record the trade and request one callback per batch, all now, so the last follower isn't a
    /// round trip behind.
    function _trade(LeaderTrade memory t) internal {
        trades[t.tradeId] = t;
        emit TradeDetected(
            t.tradeId, t.leader, t.token, t.isBuy, t.amount, t.originTx, t.originBlock, t.fraction
        );
        uint256 count = followerCount[t.leader];
        uint256 b = batchSize;
        uint256 batches = (count + b - 1) / b;
        if (batches > MAX_FANOUT) batches = MAX_FANOUT;
        uint256 planned = batches * b;
        for (uint256 i; i < batches; i++) {
            _requestTrade(t, i * b, planned, count);
        }
    }

    /// @dev Gas sized for the vaults this batch actually reaches.
    function _requestTrade(LeaderTrade memory t, uint256 cursor, uint256 planned, uint256 count) internal {
        uint256 b = batchSize;
        uint256 n = count > cursor ? count - cursor : 1;
        if (n > b) n = b;
        _callback(abi.encodeWithSignature(ON_TRADE, address(0), t, cursor, b, planned), callbackGas(n));
    }

    function _callback(bytes memory payload, uint64 gasLimit) internal {
        SYSTEM.requestCallbackV_1_0(
            ISystemContract.CallbackConfiguration_V_1_0({
                chainId: ORIGIN_CHAIN_ID, recipient: EXECUTOR, gasLimit: gasLimit, payload: payload
            })
        );
    }

    /// @notice Callback gas for `vaults` vaults: overhead plus VAULT_GAS each, never below Reactive's minimum.
    function callbackGas(uint256 vaults) public pure returns (uint64) {
        // casting to 'uint64' is safe because vaults <= MAX_BATCH keeps this far below 2^64
        // forge-lint: disable-next-line(unsafe-typecast)
        uint64 g = CALLBACK_OVERHEAD + VAULT_GAS * uint64(vaults);
        return g < MIN_CALLBACK_GAS ? MIN_CALLBACK_GAS : g;
    }

    // ================================================================================== subscriptions

    /// @dev Subscribe on a leader's first follower, unsubscribe after the last one leaves.
    function _onFollowers(address leader, uint256 count) internal {
        uint256 prev = followerCount[leader];
        followerCount[leader] = count;
        if (prev == 0 && count > 0) {
            epochOf[leader]++; // forget positions from an earlier subscription; the executor re-snapshots
            _subLeader(leader, true);
            emit LeaderSubscribed(leader);
        } else if (prev > 0 && count == 0) {
            _subLeader(leader, false);
            emit LeaderUnsubscribed(leader);
        }
    }

    /// @dev Transfer from any contract: topic1 = leader (sent) and topic2 = leader (received). unsubscribe
    /// must mirror subscribe exactly.
    function _subLeader(address leader, bool on) internal {
        uint256 l = uint256(uint160(leader));
        if (on) {
            SYSTEM.subscribe(ORIGIN_CHAIN_ID, address(0), TRANSFER_TOPIC, l, REACTIVE_IGNORE, REACTIVE_IGNORE);
            SYSTEM.subscribe(ORIGIN_CHAIN_ID, address(0), TRANSFER_TOPIC, REACTIVE_IGNORE, l, REACTIVE_IGNORE);
        } else {
            SYSTEM.unsubscribe(
                ORIGIN_CHAIN_ID, address(0), TRANSFER_TOPIC, l, REACTIVE_IGNORE, REACTIVE_IGNORE
            );
            SYSTEM.unsubscribe(
                ORIGIN_CHAIN_ID, address(0), TRANSFER_TOPIC, REACTIVE_IGNORE, l, REACTIVE_IGNORE
            );
        }
    }

    function _sub(address emitter, uint256 topic0) internal {
        SYSTEM.subscribe(ORIGIN_CHAIN_ID, emitter, topic0, REACTIVE_IGNORE, REACTIVE_IGNORE, REACTIVE_IGNORE);
    }

    // ============================================================================================ owner

    function setToken(address token, bool allowed) external onlyOwner {
        _setToken(token, allowed);
    }

    function setVenue(address venue, bool allowed) external onlyOwner {
        _setVenue(venue, allowed);
    }

    function setBatchSize(uint256 batchSize_) external onlyOwner {
        _setBatch(batchSize_);
    }

    /// @notice Pay any outstanding debt to the system contract from this contract's REACT balance.
    function coverDebt() external {
        uint256 debt = SYSTEM.debt(address(this));
        _coverDebt();
        emit DebtCovered(debt, address(this).balance);
    }

    /// @notice Return spare REACT (the operator's fee balance; no user funds live here).
    function withdrawFees(address payable to, uint256 amount) external onlyOwner {
        _pay(to, amount);
    }

    // ============================================================================================ views

    /// @notice REACT available and what's owed to the system contract. Any debt stops all execution.
    function funding() external view returns (uint256 balance, uint256 debt) {
        return (address(this).balance, SYSTEM.debt(address(this)));
    }

    function tokens() external view returns (address[] memory) {
        return tokenList;
    }

    function venues() external view returns (address[] memory) {
        return venueList;
    }

    function trade(uint256 id) external view returns (LeaderTrade memory) {
        return trades[id];
    }

    /// @notice A followed leader's balance of `token` as this contract has followed it: the executor's
    /// snapshot when they got their first follower (or a later resync), plus every transfer seen since.
    function positionOf(address leader, address token) public view returns (uint256) {
        Position memory p = _positions[leader][token];
        return p.epoch == epochOf[leader] ? p.amount : 0;
    }

    function _setToken(address token, bool allowed) internal {
        if (allowed && !isToken[token]) tokenList.push(token);
        isToken[token] = allowed;
        emit TokenSet(token, allowed);
    }

    function _setVenue(address venue, bool allowed) internal {
        if (allowed && !isVenue[venue]) venueList.push(venue);
        isVenue[venue] = allowed;
        emit VenueSet(venue, allowed);
    }

    function _setBatch(uint256 b) internal {
        if (b == 0 || b > MAX_BATCH) revert InvalidBatch();
        batchSize = b;
        emit BatchSizeSet(b);
    }
}
