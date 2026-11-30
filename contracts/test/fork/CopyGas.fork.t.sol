// SPDX-License-Identifier: MIT
pragma solidity ^0.8.29;

import { Test, console } from "forge-std/Test.sol";
import { IERC20 } from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import { IERC20Metadata } from "@openzeppelin/contracts/token/ERC20/extensions/IERC20Metadata.sol";
import { IPayable } from "reactive-lib/interfaces/IPayable.sol";
import { UniswapV4Adapter } from "../../src/UniswapV4Adapter.sol";
import { IPoolManagerV4 } from "../../src/interfaces/IPoolManagerV4.sol";
import { IAggregatorV3 } from "../../src/interfaces/IAggregatorV3.sol";
import { AlonqExecutor } from "../../src/AlonqExecutor.sol";
import { AlonqVault } from "../../src/AlonqVault.sol";
import { AlonqVaultFactory } from "../../src/AlonqVaultFactory.sol";
import { AlonqConfig } from "../../src/AlonqConfig.sol";
import { TokenRegistry } from "../../src/TokenRegistry.sol";
import { LeaderRegistry } from "../../src/LeaderRegistry.sol";
import { EligibilityRegistry } from "../../src/EligibilityRegistry.sol";
import { Rules, LeaderTrade } from "../../src/libraries/AlonqTypes.sol";
import { DeployRobinhood } from "../../script/DeployRobinhood.s.sol";

/// @dev The mainnet deploy's own token list and routes: every Stock Token with a Chainlink feed and a route within
/// 1% of it (config/robinhood-feeds.json, config/routes).
contract ListedTokens is DeployRobinhood {
    function load()
        external
        returns (TokenRegistry.Seed[] memory seeds, bytes[] memory buys, bytes[] memory sells)
    {
        seeds = _seeds();
        buys = new bytes[](seeds.length);
        sells = new bytes[](seeds.length);
        for (uint256 i; i < seeds.length; i++) {
            (buys[i], sells[i]) = _routes(_symbol(i));
        }
    }
}

interface IChainlinkProxy {
    function aggregator() external view returns (address);
}

/// @notice Real copied buys on a Robinhood Chain fork: the real Stock Tokens (beacon proxies), Chainlink feeds and
/// Uniswap v4 pools, the deploy's routes, and a vault that grows to hold every listed token. Each measured buy runs
/// from cold state, with the stop-loss off and on, against AlonqExecutor.VAULT_GAS. Runs when ROBINHOOD_RPC is set.
contract CopyGasForkTest is Test {
    address constant USDG = 0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168;
    IPoolManagerV4 constant POOL_MANAGER = IPoolManagerV4(0x8366a39CC670B4001A1121B8F6A443A643e40951);
    bytes32 constant IMPL_SLOT = 0x360894a13ba1a3210667c828492db98dca3e2076cc3735a920a3ca505d382bbc;
    bytes32 constant BEACON_SLOT = 0xa3f0ad74e5423aebfd80d3ef4346578335a9a72aeaee59ff6cb3582b35133d50;

    TokenRegistry registry;
    AlonqConfig config;
    AlonqExecutor executor;
    UniswapV4Adapter adapter;
    AlonqVault vault;
    address owner;
    TokenRegistry.Seed[] seeds;
    address[] warm; // every contract a copy touches, cooled before each measurement

    function setUp() public {
        string memory rpc = vm.envOr("ROBINHOOD_RPC", string(""));
        if (bytes(rpc).length == 0) {
            vm.skip(true);
            return;
        }
        vm.createSelectFork(rpc);
    }

    function _deploy() internal {
        (TokenRegistry.Seed[] memory s, bytes[] memory buys, bytes[] memory sells) = new ListedTokens().load();
        for (uint256 i; i < s.length; i++) {
            seeds.push(s[i]);
        }
        registry = new TokenRegistry(address(this), IERC20Metadata(USDG), s);
        config = new AlonqConfig(address(this), IAggregatorV3(address(0)));
        bytes2[] memory blocked = new bytes2[](0);
        EligibilityRegistry eligibility = new EligibilityRegistry(address(this), 1, blocked);
        LeaderRegistry leaders = new LeaderRegistry();
        adapter = new UniswapV4Adapter(address(this), POOL_MANAGER, IERC20(USDG));
        for (uint256 i; i < s.length; i++) {
            adapter.setRoute(s[i].token, buys[i], sells[i]);
        }
        executor =
            new AlonqExecutor(IPayable(payable(makeAddr("proxy"))), makeAddr("reactive"), registry, leaders);
        AlonqVaultFactory factory =
            new AlonqVaultFactory(executor, registry, config, eligibility, IERC20(USDG), adapter);
        executor.setFactory(address(factory));
        address leader = makeAddr("leader");
        vm.prank(leader);
        leaders.list("Ada", "@ada", 0);

        _createVault(factory, eligibility, leader);
        _collectWarm(s);
    }

    function _createVault(AlonqVaultFactory factory, EligibilityRegistry eligibility, address leader)
        internal
    {
        uint256 pk;
        (owner, pk) = makeAddrAndKey("follower");
        deal(USDG, owner, 20_000e6);
        EligibilityRegistry.Attestation memory a = EligibilityRegistry.Attestation({
            wallet: owner,
            country: bytes2("DE"),
            notUSPerson: true,
            termsVersion: 1,
            issuedAt: uint64(block.timestamp)
        });
        (uint8 v, bytes32 r, bytes32 sg) = vm.sign(pk, eligibility.digest(a));
        Rules memory rules = Rules({
            copyBps: 1000,
            maxPerStockBps: 10_000,
            weekdayGuardBps: 200,
            offHoursGuardBps: 300,
            followSells: true,
            maxPerTradeUsd: 1000e6,
            stopLossFloorUsd: 0,
            minTradeUsd: 5e6,
            minLeaderTradeUsd: 0
        });
        vm.startPrank(owner);
        IERC20(USDG).approve(address(factory), 20_000e6);
        vault = AlonqVault(
            factory.createVault(leader, rules, 20_000e6, abi.encode(a, abi.encodePacked(r, sg, v)))
        );
        vm.stopPrank();
    }

    function _collectWarm(TokenRegistry.Seed[] memory s) internal {
        warm.push(address(vault));
        warm.push(address(registry));
        warm.push(address(config));
        warm.push(address(adapter));
        warm.push(address(POOL_MANAGER));
        warm.push(USDG);
        warm.push(_slot(USDG, IMPL_SLOT));
        address beacon = _slot(s[0].token, BEACON_SLOT);
        warm.push(beacon);
        (bool ok, bytes memory ret) = beacon.staticcall(abi.encodeWithSignature("implementation()"));
        if (ok && ret.length == 32) warm.push(abi.decode(ret, (address)));
        for (uint256 i; i < s.length; i++) {
            warm.push(s[i].token);
            warm.push(address(s[i].feed));
            try IChainlinkProxy(address(s[i].feed)).aggregator() returns (address agg) {
                warm.push(agg);
            } catch { }
        }
    }

    function _slot(address a, bytes32 slot) internal view returns (address) {
        return address(uint160(uint256(vm.load(a, slot))));
    }

    function _buy(address token, uint256 id) internal returns (bool copied) {
        LeaderTrade memory t =
            LeaderTrade(id, makeAddr("leader"), token, true, 1e18, bytes32(0), block.number, 0, id);
        uint256 before = IERC20(token).balanceOf(address(vault));
        vm.prank(address(executor));
        vault.copy(t, 300e6); // the leader's $300 buy: the follower copies $30
        return IERC20(token).balanceOf(address(vault)) > before;
    }

    /// @dev A copy of the leader adding to the first position, cold, with the executor's exact per-vault cap.
    function _measure(bool stopLoss) internal returns (uint256 used) {
        uint256 snap = vm.snapshotState();
        if (stopLoss) {
            Rules memory r = vault.rules();
            r.stopLossFloorUsd = 1e6; // on, far below the vault's value: the check runs after every copy
            vm.prank(owner);
            vault.setRules(r);
        }
        for (uint256 i; i < warm.length; i++) {
            vm.cool(warm[i]);
        }
        LeaderTrade memory t = LeaderTrade(
            9999, makeAddr("leader"), seeds[0].token, true, 1e18, bytes32(0), block.number, 0, 9999
        );
        uint256 cap = executor.VAULT_GAS();
        uint256 before = IERC20(seeds[0].token).balanceOf(address(vault));
        vm.prank(address(executor));
        uint256 g = gasleft();
        (bool ok,) = address(vault).call{ gas: cap }(abi.encodeCall(AlonqVault.copy, (t, 300e6)));
        used = g - gasleft();
        assertTrue(ok, "within the per-vault cap");
        assertGt(IERC20(seeds[0].token).balanceOf(address(vault)), before, "and it bought");
        vm.revertToState(snap);
    }

    /// Run with LIST_MAX_BPS unset for today's listing (10 tokens within 1%), or wide (e.g. 10000) to grow the
    /// vault past it: a token whose buy is refused by the guard is passed over, so every measured position is real.
    function test_fork_copiedBuyGasUpToEveryListedToken() public {
        _deploy();
        console.log("tokens with routes in this run", seeds.length);
        uint256[5] memory checkpoints = [uint256(1), 8, 16, 24, 32];
        uint256 held;
        uint256 next;
        uint256 worst;
        for (uint256 c; c < checkpoints.length; c++) {
            while (held < checkpoints[c] && next < seeds.length) {
                if (_buy(seeds[next].token, next + 1)) held++;
                next++;
            }
            if (held == 0) break;
            uint256 off = _measure(false);
            uint256 on = _measure(true);
            if (on > worst) worst = on;
            if (off > worst) worst = off;
            console.log(string.concat("positions ", vm.toString(held), ": stop-loss off / on"), off, on);
            if (next == seeds.length) break;
        }
        uint256 cap = executor.VAULT_GAS();
        console.log("worst real copied buy", worst);
        console.log("per-vault cap", cap);
        console.log("margin", cap > worst ? cap - worst : 0);
    }
}
