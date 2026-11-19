// SPDX-License-Identifier: MIT
pragma solidity ^0.8.29;

import { IERC20 } from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import { AbstractCallback } from "reactive-lib/base/AbstractCallback.sol";
import { IPayable } from "reactive-lib/interfaces/IPayable.sol";
import { AlonqVault } from "./AlonqVault.sol";
import { TokenRegistry } from "./TokenRegistry.sol";
import { LeaderRegistry } from "./LeaderRegistry.sol";

/// @title AlonqExecutor
/// @notice The only contract that receives ALONQ callbacks on Robinhood Chain. It authenticates each
/// callback (callback proxy + the ALONQ reactive contract), values the leader's trade once, then walks
/// one batch of that leader's follower vaults. Each vault decides for itself under its own rules.
/// @dev Holds no user funds. Holds ETH to pay for callbacks (the proxy pulls it via `pay`).
contract AlonqExecutor is AbstractCallback {
    /// @notice Vaults per callback. Must match AlonqReactive.BATCH.
    uint256 public constant BATCH = 8;
    /// @notice Gas cap per vault, so one expensive or broken vault can't starve the rest of the batch.
    uint256 public constant VAULT_GAS = 350_000;
    /// @notice Vaults per stop-loss sweep callback.
    uint256 public constant SWEEP_BATCH = 16;

    TokenRegistry public immutable REGISTRY;
    LeaderRegistry public immutable LEADERS;
    address public immutable DEPLOYER;

    address public factory;
    mapping(address vault => bool) public isVault;
    address[] public allVaults;
    mapping(address leader => address[]) internal followers;
    mapping(address vault => uint256) internal slot; // index + 1 in followers[leaderOf[vault]]
    mapping(address vault => address) public leaderOf;

    event VaultRegistered(address indexed vault);
    /// @notice AlonqReactive tracks this to fan out one callback per batch.
    event FollowerCountChanged(address indexed leader, uint256 count);
    /// @notice More followers than the planned batches covered; AlonqReactive sends the next batch.
    event BatchPending(uint256 indexed tradeId, address indexed leader, uint256 nextCursor);
    event TradeProcessed(
        uint256 indexed tradeId,
        address indexed leader,
        uint256 cursor,
        uint256 processed,
        uint256 valueOrFraction
    );
    event SweepPending(uint256 nextCursor);
    event SweepProcessed(uint256 cursor, uint256 checked, uint256 stopped);

    error OnlyDeployer();
    error OnlyFactory();
    error OnlyVault();
    error FactoryAlreadySet();
    error LeaderNotListed();
    error AlreadyFollowing();
    error NotFollowing();

    /// @param callbackProxy Reactive callback proxy on this chain (Robinhood: 0x476F…3585).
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
        followers[leader].push(msg.sender);
        slot[msg.sender] = followers[leader].length;
        leaderOf[msg.sender] = leader;
        emit FollowerCountChanged(leader, followers[leader].length);
    }

    /// @notice Called by a vault when its owner unfollows or switches leader. O(1) swap-and-pop.
    function removeFollower(address leader) external {
        if (!isVault[msg.sender]) revert OnlyVault();
        if (leaderOf[msg.sender] != leader || slot[msg.sender] == 0) revert NotFollowing();
        address[] storage list = followers[leader];
        uint256 i = slot[msg.sender] - 1;
        address last = list[list.length - 1];
        list[i] = last;
        slot[last] = i + 1;
        list.pop();
        delete slot[msg.sender];
        delete leaderOf[msg.sender];
        emit FollowerCountChanged(leader, list.length);
    }

    // ============================================================================== callbacks

    /// @notice Copy one leader trade into followers[cursor .. cursor + BATCH).
    /// @param rc Overwritten by Reactive with the sending reactive contract's address.
    /// @param planned How many followers the reactive contract's parallel callbacks cover. Only the
    /// batch that reaches `planned` asks for more (BatchPending), so parallel batches never double up.
    function onLeaderTrade(
        address rc,
        address leader,
        address token,
        bool isBuy,
        uint256 amount,
        uint256 tradeId,
        uint256 cursor,
        uint256 planned
    ) external onlyServiceProvider onlyCallbackSender(rc) {
        address[] storage list = followers[leader];
        uint256 n = list.length;
        uint256 end = cursor + BATCH < n ? cursor + BATCH : n;

        // Value the leader's trade once for the whole batch.
        uint256 valueOrFraction;
        if (isBuy) {
            TokenRegistry.Quote memory q = REGISTRY.quote(token);
            valueOrFraction = amount * q.price / 10 ** q.decimals; // leader's notional in USDG
        } else {
            // Fraction of the position the leader sold: amount / (balance before the sale).
            uint256 remaining = IERC20(token).balanceOf(leader);
            valueOrFraction = amount * 1e18 / (remaining + amount);
        }

        for (uint256 i = cursor; i < end; i++) {
            AlonqVault vault = AlonqVault(list[i]);
            if (isBuy) {
                try vault.copyBuy{ gas: VAULT_GAS }(token, valueOrFraction, tradeId) { } catch { }
            } else {
                try vault.copySell{ gas: VAULT_GAS }(token, valueOrFraction, tradeId) { } catch { }
            }
        }

        emit TradeProcessed(tradeId, leader, cursor, end > cursor ? end - cursor : 0, valueOrFraction);
        if (end < n && end >= planned) emit BatchPending(tradeId, leader, end);
    }

    /// @notice Stop-loss sweep over allVaults[cursor .. cursor + SWEEP_BATCH), driven by Reactive cron.
    function onCronSweep(address rc, uint256 cursor) external onlyServiceProvider onlyCallbackSender(rc) {
        uint256 n = allVaults.length;
        uint256 end = cursor + SWEEP_BATCH < n ? cursor + SWEEP_BATCH : n;
        uint256 triggered;
        for (uint256 i = cursor; i < end; i++) {
            try AlonqVault(allVaults[i]).checkStop{ gas: VAULT_GAS }() returns (bool stopped) {
                if (stopped) triggered++;
            } catch { }
        }
        emit SweepProcessed(cursor, end > cursor ? end - cursor : 0, triggered);
        if (end < n) emit SweepPending(end);
    }

    /// @notice Pay any outstanding callback debt from this contract's ETH balance.
    function coverDebt() external {
        _coverDebt();
    }

    /// @notice Return spare ETH (the operator's callback-fee balance; no user funds live here).
    function withdrawFees(address payable to, uint256 amount) external {
        if (msg.sender != DEPLOYER) revert OnlyDeployer();
        _pay(to, amount);
    }

    // ================================================================================== views

    function followerCount(address leader) external view returns (uint256) {
        return followers[leader].length;
    }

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
}
