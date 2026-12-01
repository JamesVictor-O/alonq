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
/// or as receiver (topic2). It also subscribes to the Uniswap v4 `Swap` event of each registered Stock Token
/// pool (`setPools`). A leader's Stock Token transfer is a trade only when the same transaction swapped that token
/// in a registered pool in the same direction: tokens in with a buy swap is a BUY, tokens out with a sell swap is a
/// SELL, sized at most at what the pool swapped. Whatever route delivered them (the PoolManager, a Universal Router
/// or another router), the swap is the proof; a transfer with no swap (a gift, a wallet move, a liquidity deposit
/// or withdrawal) is never copied and is logged as TransferIgnored. The two events are paired in either order.
/// Every transfer also updates its record of the leader's position, so a sell's fraction is fixed at detection
/// (see `positionOf`). A trade fans out as parallel callbacks to AlonqExecutor, one per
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
    /// @notice Uniswap v4 PoolManager's Swap: amounts are the swapper's deltas (positive: received from the pool).
    uint256 internal constant SWAP_TOPIC =
        uint256(keccak256("Swap(bytes32,address,int128,int128,uint160,uint128,int24,uint24)"));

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
    mapping(address => bool) public isVenue; // where registered pools' Swap events come from (the v4 PoolManager)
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

    /// @notice A registered pool: its Stock Token, and whether that token is the pool's currency0.
    struct Pool {
        address token;
        bool tokenIs0;
    }

    /// @notice One transaction's swaps of a token: how much the pools paid out (bought) and took in (sold).
    struct TxSwaps {
        bytes32 txHash;
        uint128 bought;
        uint128 sold;
    }

    /// @notice A leader's transfer waiting for its swap (a sell can settle before its swap is logged).
    struct Pending {
        bytes32 txHash;
        address leader;
        bool isBuy;
        uint64 logIndex;
        address counterparty;
        uint96 blockNumber;
        uint128 amount;
        uint128 before; // the leader's recorded position before it
    }

    mapping(address source => mapping(bytes32 poolId => Pool)) public pools;
    mapping(address token => TxSwaps) internal _swaps;
    /// @dev Leaders' transfers of a token waiting for their swap, all from one transaction (the latest).
    mapping(address token => Pending[]) internal _pending;
    /// @dev Origin logs already applied (txHash, logIndex).
    mapping(bytes32 => bool) internal _seen;
    /// @dev How much of a transaction's swaps of a token, one side, has been reported as leaders' trades: later pieces
    /// of a split delivery, and other leaders in the same transaction, share what the pools swapped, never past it.
    mapping(bytes32 => uint256) internal _reported;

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
    event PoolSet(address indexed source, bytes32 indexed poolId, address indexed token, bool tokenIs0);
    event BatchSizeSet(uint256 batchSize);
    event Funded(address indexed from, uint256 amount, uint256 balance);
    event DebtCovered(uint256 amount, uint256 balance);

    error NotOwner();
    error InvalidBatch();
    error InvalidPool();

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
        } else if (t0 == SWAP_TOPIC && log_.chainId == ORIGIN_CHAIN_ID) {
            _onSwap(log_);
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

    /// @notice Which way a Stock Token transfer could be a trade for a followed leader, before the swap check.
    /// @return kind 1 = into a leader (a buy, if the transaction swapped the token that way), 2 = out of a leader
    /// (a sell, likewise), 3 = never a trade (leader to leader, a mint or a burn), 0 = not about a followed leader.
    function classify(address token, address from, address to)
        public
        view
        returns (uint8 kind, address leader, address counterparty)
    {
        if (!isToken[token]) return (0, address(0), address(0));
        bool toLeader = followerCount[to] > 0;
        bool fromLeader = followerCount[from] > 0;
        if (toLeader && fromLeader) return (3, to, from);
        if (toLeader) return (from == address(0) ? 3 : 1, to, from);
        if (fromLeader) return (to == address(0) ? 3 : 2, from, to);
        return (0, address(0), address(0));
    }

    /// @dev A registered pool's swap: record it for its transaction, then confirm a leader's transfer waiting for it.
    function _onSwap(LogRecord calldata log_) internal {
        Pool memory p = pools[log_.contractAddress][bytes32(log_.topic1)];
        if (p.token == address(0)) return; // not a registered Stock Token pool
        bytes32 txHash = bytes32(log_.txHash);
        _settle(p.token, txHash);
        (int128 a0, int128 a1) = abi.decode(log_.data, (int128, int128));
        int128 d = p.tokenIs0 ? a0 : a1;
        TxSwaps memory s = _swaps[p.token];
        if (s.txHash != txHash) s = TxSwaps(txHash, 0, 0);
        // casting is safe: the sign is checked first, and int128.min is not a real swap amount
        // forge-lint: disable-next-line(unsafe-typecast)
        if (d > 0) s.bought += uint128(d);
        // forge-lint: disable-next-line(unsafe-typecast)
        else if (d < 0) s.sold += uint128(-d);
        _swaps[p.token] = s;

        // Confirm every waiting transfer of this transaction that the swaps now prove; keep the rest waiting.
        Pending[] memory waiting = _pending[p.token];
        if (waiting.length == 0) return;
        delete _pending[p.token];
        for (uint256 i; i < waiting.length; i++) {
            uint128 swapped = waiting[i].isBuy ? s.bought : s.sold;
            if (swapped > 0) _confirm(waiting[i], p.token, swapped);
            else _pending[p.token].push(waiting[i]);
        }
    }

    function _onTransfer(LogRecord calldata log_) internal {
        address token = log_.contractAddress;
        address from = address(uint160(log_.topic1));
        address to = address(uint160(log_.topic2));
        (uint8 kind, address leader, address counterparty) = classify(token, from, to);
        if (kind == 0) return;
        // Each origin log applies once: a re-delivered log neither moves the position again nor trades again.
        bytes32 logKey = keccak256(abi.encode(log_.txHash, log_.logIndex));
        if (_seen[logKey]) return;
        _seen[logKey] = true;
        uint256 amount = abi.decode(log_.data, (uint256));
        bytes32 txHash = bytes32(log_.txHash);
        _settle(token, txHash);

        uint256 before = positionOf(leader, token);
        if (followerCount[from] > 0) _move(from, token, amount, false);
        if (followerCount[to] > 0) _move(to, token, amount, true);
        if (kind == 3) {
            emit TransferIgnored(leader, token, counterparty, amount, leader == to, txHash);
            return;
        }

        Pending memory w = Pending({
            txHash: txHash,
            leader: leader,
            isBuy: kind == 1,
            // casting is safe: log indexes and block numbers fit these widths
            // forge-lint: disable-next-line(unsafe-typecast)
            logIndex: uint64(log_.logIndex),
            counterparty: counterparty,
            // forge-lint: disable-next-line(unsafe-typecast)
            blockNumber: uint96(log_.blockNumber),
            amount: _u128(amount),
            before: _u128(before)
        });
        TxSwaps memory s = _swaps[token];
        uint128 swapped = s.txHash == txHash ? (w.isBuy ? s.bought : s.sold) : 0;
        if (swapped > 0) _confirm(w, token, swapped);
        else _pending[token].push(w); // its swap may still come in this transaction
    }

    /// @dev Transfers waiting on a transaction that has ended without their swap were not trades.
    function _settle(address token, bytes32 txHash) internal {
        Pending[] storage waiting = _pending[token];
        if (waiting.length == 0 || waiting[0].txHash == txHash) return;
        for (uint256 i; i < waiting.length; i++) {
            Pending memory w = waiting[i];
            emit TransferIgnored(w.leader, token, w.counterparty, w.amount, w.isBuy, w.txHash);
        }
        delete _pending[token];
    }

    /// @dev A leader's transfer with its swap. Everything reported for a (transaction, token, side), across every
    /// transfer and every leader, stays within what the pools swapped in that transaction (a router's fee or refund
    /// doesn't inflate it; a split delivery adds up). The fraction a sell takes is fixed here, against the position
    /// just before it; unknown (the record is short): 0, and the executor falls back.
    function _confirm(Pending memory w, address token, uint128 swapped) internal {
        bytes32 key = keccak256(abi.encode(w.txHash, token, w.isBuy));
        uint256 done = _reported[key];
        if (done >= swapped) return; // all of what was swapped is already reported
        uint256 amount = w.amount < swapped - done ? w.amount : swapped - done;
        _reported[key] = done + amount;
        uint256 fraction;
        if (!w.isBuy && amount > 0 && w.before >= amount) fraction = amount * WAD / w.before;
        _trade(
            LeaderTrade({
                tradeId: ++tradeId,
                leader: w.leader,
                token: token,
                isBuy: w.isBuy,
                amount: amount,
                originTx: w.txHash,
                originBlock: w.blockNumber,
                fraction: fraction,
                originLogIndex: w.logIndex
            })
        );
    }

    function _u128(uint256 x) internal pure returns (uint128) {
        // casting to 'uint128' is safe because of the clamp
        // forge-lint: disable-next-line(unsafe-typecast)
        return x > type(uint128).max ? type(uint128).max : uint128(x);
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

    /// @notice Register Stock Token pools whose Swap events prove a leader's trade, and subscribe to them. The source
    /// must be a venue (the v4 PoolManager), the token an official Stock Token. Unregistered pools never count.
    function setPools(
        address source,
        bytes32[] calldata ids,
        address[] calldata tokens_,
        bool[] calldata tokenIs0
    ) external onlyOwner {
        if (!isVenue[source] || ids.length != tokens_.length || ids.length != tokenIs0.length) revert InvalidPool();
        for (uint256 i; i < ids.length; i++) {
            if (!isToken[tokens_[i]]) revert InvalidPool();
            if (pools[source][ids[i]].token == address(0)) {
                SYSTEM.subscribe(
                    ORIGIN_CHAIN_ID, source, SWAP_TOPIC, uint256(ids[i]), REACTIVE_IGNORE, REACTIVE_IGNORE
                );
            }
            pools[source][ids[i]] = Pool(tokens_[i], tokenIs0[i]);
            emit PoolSet(source, ids[i], tokens_[i], tokenIs0[i]);
        }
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
