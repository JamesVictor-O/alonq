// SPDX-License-Identifier: MIT
pragma solidity ^0.8.29;

import { IERC20 } from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import { AbstractCallback } from "reactive-lib/base/AbstractCallback.sol";
import { IPayable } from "reactive-lib/interfaces/IPayable.sol";
import { AlonqVault } from "./AlonqVault.sol";
import { TokenRegistry } from "./TokenRegistry.sol";
import { LeaderRegistry } from "./LeaderRegistry.sol";
import { LeaderTrade, SkipReason } from "./libraries/AlonqTypes.sol";
import { PriceGuard } from "./libraries/PriceGuard.sol";
import { AlonqGas } from "./libraries/AlonqGas.sol";

/// @title AlonqExecutor
/// @notice The only contract that receives ALONQ callbacks on the destination chain, and the only caller a
/// vault accepts for trades. It authenticates each callback (callback proxy + the ALONQ reactive contract),
/// values the leader's trade once (USD at the feed price for buys; for sells, the fraction AlonqReactive
/// fixed at detection), then walks
/// one batch of that leader's follower vaults. Each vault decides for itself under its own rules; a vault
/// that fails is reported and the batch carries on.
/// @dev Holds no user funds and has no path to move them: it only calls vault.copy / vault.checkStop, whose
/// swaps return output to the vault. It holds ETH to pay for callbacks (the proxy pulls it via `pay`).
contract AlonqExecutor is AbstractCallback {
    /// @notice Gas cap per vault in a copy batch, so one expensive or broken vault can't starve the rest
    /// (AlonqGas.COPY_VAULT_GAS, shared with AlonqReactive's request). A copied buy values every position, so it
    /// grows with the vault's positions: ~301k with one and a real Uniswap v4 swap, measured on a Robinhood fork.
    uint256 public constant VAULT_GAS = AlonqGas.COPY_VAULT_GAS;
    /// @notice Gas cap per vault in a sweep (maintain: the stop-loss check, then sales). Valuing a vault costs
    /// ~20k per position cold and a real Uniswap v4 sale ~225k (Robinhood fork), so 1.5M covers valuing every
    /// listed token (32) and still leaves room for several sales; the vault's own sale loop stops with
    /// AlonqVault.SALE_GAS (350k) in hand, so a capped call never runs out mid-sale. Fees are charged on gas used.
    uint256 public constant SWEEP_VAULT_GAS = AlonqGas.SWEEP_VAULT_GAS;
    /// @notice Vaults per sweep callback: 4 × SWEEP_VAULT_GAS fits AlonqReactive.SWEEP_CALLBACK_GAS (7M) after the
    /// callback proxy's withholding (130k on Robinhood Chain) and the 1/64 each call keeps back.
    uint256 public constant SWEEP_BATCH = AlonqGas.SWEEP_BATCH;
    uint256 internal constant WAD = 1e18;

    TokenRegistry public immutable REGISTRY;
    LeaderRegistry public immutable LEADERS;
    address public immutable DEPLOYER;

    address public factory;
    mapping(address vault => bool) public isVault;
    address[] public allVaults;
    /// @dev A leader's follower slots, in a fixed order: an unfollow empties its slot (address(0)) instead of moving
    /// another follower into it, so a batch's range never shifts under an in-flight trade; a new follower fills a
    /// free slot. The list resets when the last follower leaves.
    mapping(address leader => address[]) internal followers;
    mapping(address leader => uint256[]) internal freeSlots;
    mapping(address leader => uint256) internal active; // followers, not counting empty slots
    mapping(address vault => uint256) internal slot; // index + 1 in followers[leaderOf[vault]]
    /// @notice The block a vault started following its leader: trades from before it are never copied to it, even
    /// when a later batch of that trade reaches its slot.
    mapping(address vault => uint256) public followedAt;
    mapping(address vault => address) public leaderOf;
    /// @notice Each leader trade is copied at most once per vault. Keyed by the origin log (`tradeKey`), which is
    /// the same on every delivery and in every batch, and by the vault's address, so a follower that moved in the
    /// list (swap-and-pop on unfollow) is still recognised. Set before the vault is called; cleared again if the
    /// call reverts, so a failed copy is never recorded as done and a later delivery may retry it. A vault that
    /// declined (its own Skipped) counts as done.
    mapping(bytes32 tradeKey => mapping(address vault => bool)) public copied;

    event VaultRegistered(address indexed vault);
    /// @notice AlonqReactive tracks this to subscribe to a leader on the first follower and drop them after the last,
    /// and to plan a trade's batches. `count` is the leader's follower slots (empty ones included): 0 only when nobody
    /// follows.
    event FollowerCountChanged(address indexed leader, uint256 count);
    /// @notice A leader's real balance of a Stock Token at this point in the chain. AlonqReactive replaces
    /// its record of the position with it, so sell fractions start (and, after a resync, stay) exact.
    event LeaderPosition(address indexed leader, address indexed token, uint256 balance);
    /// @notice More followers than the planned batches covered; AlonqReactive sends the next batch.
    event BatchPending(uint256 indexed tradeId, address indexed leader, uint256 nextCursor);
    event TradeProcessed(
        uint256 indexed tradeId,
        address indexed leader,
        address indexed token,
        bool isBuy,
        uint256 amount,
        uint256 valueOrFraction,
        bytes32 originTx,
        uint256 cursor,
        uint256 processed
    );
    /// @notice This vault already handled this trade (a duplicate delivery): nothing was done.
    event CopyAlreadyProcessed(address indexed vault, uint256 indexed tradeId, bytes32 indexed tradeKey);
    /// @notice A vault's copy call itself failed (out of gas, unexpected revert): SkipReason.ExecutionFailed.
    event CopyFailed(
        address indexed vault,
        uint256 indexed tradeId,
        address indexed leader,
        address token,
        bool isBuy,
        SkipReason reason,
        bytes32 originTx,
        bytes revertData
    );
    event SweepPending(uint256 nextCursor);
    event SweepProcessed(uint256 cursor, uint256 checked, uint256 stopped);
    event StopLossChecked(address indexed vault, bool stopped);
    /// @notice ETH received for callback fees, and debt paid to the callback proxy: for funding monitors.
    event Funded(address indexed from, uint256 amount, uint256 balance);
    event DebtCovered(uint256 amount, uint256 balance);

    error OnlyDeployer();
    error OnlyFactory();
    error OnlyVault();
    error NotAVault();
    error FactoryAlreadySet();
    error LeaderNotListed();
    error AlreadyFollowing();
    error NotFollowing();
    error NoSuchBatch();

    /// @param callbackProxy Reactive callback proxy on this chain.
    /// @param reactiveContract The AlonqReactive contract on Reactive Network (the only callback sender).
    constructor(
        IPayable callbackProxy,
        address reactiveContract,
        TokenRegistry registry_,
        LeaderRegistry leaders_
    ) payable AbstractCallback(callbackProxy, reactiveContract) {
        REGISTRY = registry_;
        LEADERS = leaders_;
        DEPLOYER = msg.sender;
        if (msg.value > 0) emit Funded(msg.sender, msg.value, msg.value);
    }

    receive() external payable override {
        emit Funded(msg.sender, msg.value, address(this).balance);
    }

    /// @notice One-time wiring, in the deploy script (the factory needs this contract's address first).
    function setFactory(address factory_) external {
        if (msg.sender != DEPLOYER) revert OnlyDeployer();
        if (factory != address(0)) revert FactoryAlreadySet();
        factory = factory_;
    }

    // ========================================================================= vault bookkeeping

    function registerVault(address vault) external {
        if (msg.sender != factory) revert OnlyFactory();
        isVault[vault] = true;
        allVaults.push(vault);
        emit VaultRegistered(vault);
    }

    /// @notice Called by a vault when its owner follows `leader`.
    function addFollower(address leader) external {
        if (!isVault[msg.sender]) revert OnlyVault();
        if (leaderOf[msg.sender] != address(0)) revert AlreadyFollowing();
        if (!LEADERS.isListed(leader)) revert LeaderNotListed();
        address[] storage list = followers[leader];
        uint256[] storage free = freeSlots[leader];
        if (free.length > 0) {
            uint256 i = free[free.length - 1];
            free.pop();
            list[i] = msg.sender;
            slot[msg.sender] = i + 1;
        } else {
            list.push(msg.sender);
            slot[msg.sender] = list.length;
        }
        leaderOf[msg.sender] = leader;
        followedAt[msg.sender] = block.number;
        active[leader]++;
        emit FollowerCountChanged(leader, list.length);
        // First follower: AlonqReactive subscribes now, so give it the positions the leader already holds.
        // Zero balances are left out (a new subscription starts every position at zero).
        if (active[leader] == 1) _snapshot(leader, REGISTRY.allTokens(), true);
    }

    /// @notice Called by a vault when its owner unfollows or switches leader. O(1): the slot is emptied, never filled
    /// by moving another follower, so no follower changes position while a trade's batches are in flight.
    function removeFollower(address leader) external {
        if (!isVault[msg.sender]) revert OnlyVault();
        if (leaderOf[msg.sender] != leader || slot[msg.sender] == 0) revert NotFollowing();
        uint256 i = slot[msg.sender] - 1;
        followers[leader][i] = address(0);
        delete slot[msg.sender];
        delete leaderOf[msg.sender];
        delete followedAt[msg.sender];
        if (--active[leader] == 0) {
            delete followers[leader]; // the last one left: start clean (AlonqReactive unsubscribes on 0)
            delete freeSlots[leader];
        } else {
            freeSlots[leader].push(i);
        }
        emit FollowerCountChanged(leader, followers[leader].length);
    }

    // ============================================================================== callbacks

    /// @notice Copy one leader trade into followers[cursor .. cursor + count). The ONLY way a trade starts.
    /// @param rc Overwritten by Reactive with the requesting reactive contract's address.
    /// @param planned Followers the reactive contract's parallel callbacks cover. Only the batch that reaches
    /// `planned` asks for more (BatchPending), so parallel batches never double up.
    function onLeaderTrade(
        address rc,
        LeaderTrade calldata t,
        uint256 cursor,
        uint256 count,
        uint256 planned
    ) external onlyServiceProvider onlyCallbackSender(rc) {
        address[] storage list = followers[t.leader];
        uint256 n = list.length;
        uint256 end = cursor + count < n ? cursor + count : n;
        uint256 valueOrFraction = _value(t);
        bytes32 key = tradeKey(t);

        for (uint256 i = cursor; i < end; i++) {
            address v = list[i];
            // An empty slot, or a follower who joined after the trade: nothing to copy.
            if (v == address(0) || followedAt[v] > t.originBlock) continue;
            _copyOne(AlonqVault(v), t, valueOrFraction, key);
        }
        _processed(t, valueOrFraction, cursor, end > cursor ? end - cursor : 0);
        if (end < n && end >= planned) emit BatchPending(t.tradeId, t.leader, end);
    }

    /// @notice Stop-loss sweep, and a retry of sells that couldn't complete, over allVaults[cursor .. cursor + SWEEP_BATCH), driven by Reactive cron.
    function onCronSweep(address rc, uint256 cursor) external onlyServiceProvider onlyCallbackSender(rc) {
        uint256 n = allVaults.length;
        uint256 end = cursor + SWEEP_BATCH < n ? cursor + SWEEP_BATCH : n;
        uint256 triggered;
        for (uint256 i = cursor; i < end; i++) {
            try AlonqVault(allVaults[i]).maintain{ gas: SWEEP_VAULT_GAS }() returns (bool stopped) {
                if (stopped) triggered++;
            } catch { }
        }
        emit SweepProcessed(cursor, end > cursor ? end - cursor : 0, triggered);
        if (end < n) emit SweepPending(end);
    }

    /// @notice Enforce one vault's stop-loss now. Anyone may call it (a scheduled job, a keeper, the owner):
    /// it only acts when the vault is below its own floor, and only sells into USDG held by that vault.
    function checkStopLoss(address vault) external returns (bool stopped) {
        if (!isVault[vault]) revert NotAVault();
        stopped = AlonqVault(vault).checkStop();
        emit StopLossChecked(vault, stopped);
    }

    /// @notice Re-send a followed leader's real balances to AlonqReactive (after a missed log, say).
    /// Operator only: each event costs the reactive contract a react() call.
    function syncLeader(address leader, address[] calldata tokens) external {
        if (msg.sender != DEPLOYER) revert OnlyDeployer();
        if (followers[leader].length == 0) revert NotFollowing();
        _snapshot(leader, tokens, false);
    }

    /// @notice Ask again for a trade's batch from `cursor` (BatchPending), when its continuation never arrived: the
    /// indexer's health view lists batches still pending. Safe to repeat: each vault copies a trade at most once.
    /// Operator only: each request costs a react() and a callback.
    function requestBatch(uint256 tradeId, address leader, uint256 cursor) external {
        if (msg.sender != DEPLOYER) revert OnlyDeployer();
        // Only a batch that has followers to reach: anything else would cost a callback and show as a stuck batch.
        if (cursor >= followers[leader].length) revert NoSuchBatch();
        emit BatchPending(tradeId, leader, cursor);
    }

    /// @notice Pay any outstanding callback debt from this contract's ETH balance.
    function coverDebt() external {
        uint256 debt = _SERVICE_PROVIDER.debt(address(this));
        _coverDebt();
        emit DebtCovered(debt, address(this).balance);
    }

    /// @notice Return spare ETH (the operator's callback-fee balance; no user funds live here).
    function withdrawFees(address payable to, uint256 amount) external {
        if (msg.sender != DEPLOYER) revert OnlyDeployer();
        _pay(to, amount);
    }

    // ================================================================================== views

    /// @notice ETH available for callbacks and what's owed to the callback proxy. Any debt stops callbacks.
    function funding() external view returns (uint256 balance, uint256 debt) {
        return (address(this).balance, _SERVICE_PROVIDER.debt(address(this)));
    }

    /// @notice How many vaults follow `leader` now.
    function followerCount(address leader) external view returns (uint256) {
        return active[leader];
    }

    /// @notice The leader's follower slots, empty ones included (what a trade's batches cover).
    function followerSlots(address leader) external view returns (uint256) {
        return followers[leader].length;
    }

    /// @notice Followers in slots [from, to); address(0) is an empty slot.
    function followersOf(address leader, uint256 from, uint256 to)
        external
        view
        returns (address[] memory out)
    {
        address[] storage list = followers[leader];
        if (to > list.length) to = list.length;
        if (from >= to) return out;
        out = new address[](to - from);
        for (uint256 i = from; i < to; i++) {
            out[i - from] = list[i];
        }
    }

    function vaultCount() external view returns (uint256) {
        return allVaults.length;
    }

    /// @notice The origin trade's identity: its transaction and log index on the origin chain.
    function tradeKey(LeaderTrade calldata t) public pure returns (bytes32) {
        return keccak256(abi.encode(t.originTx, t.originLogIndex));
    }

    /// @dev One vault, gas-capped, at most once per trade; a failure is reported, unrecorded, and the batch carries on.
    function _copyOne(AlonqVault vault, LeaderTrade calldata t, uint256 valueOrFraction, bytes32 key)
        internal
    {
        if (copied[key][address(vault)]) {
            emit CopyAlreadyProcessed(address(vault), t.tradeId, key);
            return;
        }
        copied[key][address(vault)] = true; // before the call: a repeated or re-entrant delivery finds it taken
        try vault.copy{ gas: VAULT_GAS }(t, valueOrFraction) { }
        catch (bytes memory err) {
            copied[key][address(vault)] = false; // not done: a later delivery may try again
            emit CopyFailed(
                address(vault),
                t.tradeId,
                t.leader,
                t.token,
                t.isBuy,
                SkipReason.ExecutionFailed,
                t.originTx,
                err
            );
        }
    }

    function _processed(LeaderTrade calldata t, uint256 valueOrFraction, uint256 cursor, uint256 processed)
        internal
    {
        emit TradeProcessed(
            t.tradeId, t.leader, t.token, t.isBuy, t.amount, valueOrFraction, t.originTx, cursor, processed
        );
    }

    function _snapshot(address leader, address[] memory tokens, bool skipZero) internal {
        for (uint256 i; i < tokens.length; i++) {
            uint256 bal = IERC20(tokens[i]).balanceOf(leader);
            if (bal > 0 || !skipZero) emit LeaderPosition(leader, tokens[i], bal);
        }
    }

    /// @dev A buy in USD at the feed price (whatever the leader paid with); a sell as the fraction of the
    /// position sold, as AlonqReactive fixed it at detection. If it couldn't (its record of the position was
    /// short), fall back to the leader's balance now, amount / (balanceNow + amount), and resync the record.
    function _value(LeaderTrade calldata t) internal returns (uint256) {
        if (t.isBuy) {
            (uint256 price, uint8 decimals) = REGISTRY.priceOf(t.token);
            return PriceGuard.value(t.amount, price, decimals);
        }
        if (t.fraction != 0) return t.fraction > WAD ? WAD : t.fraction;
        if (t.amount == 0) return 0;
        uint256 now_ = IERC20(t.token).balanceOf(t.leader);
        emit LeaderPosition(t.leader, t.token, now_);
        return t.amount * WAD / (now_ + t.amount);
    }
}
