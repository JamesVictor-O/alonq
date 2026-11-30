// SPDX-License-Identifier: MIT
pragma solidity ^0.8.29;

import { Test } from "forge-std/Test.sol";
import { IERC20 } from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import { IERC20Metadata } from "@openzeppelin/contracts/token/ERC20/extensions/IERC20Metadata.sol";
import { IPayable } from "reactive-lib/interfaces/IPayable.sol";
import { UniswapV4Adapter } from "../../src/UniswapV4Adapter.sol";
import { ISwapAdapter } from "../../src/interfaces/ISwapAdapter.sol";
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
import { MockFeed } from "../../src/dev/MockFeed.sol";

/// @notice Against a fork of Robinhood Chain mainnet: real PoolManager, real pools, real USDG and NVDA.
/// Skipped unless ROBINHOOD_RPC is set:
///   ROBINHOOD_RPC=https://rpc.mainnet.chain.robinhood.com forge test --match-path "test/fork/*" -vv
contract UniswapV4AdapterForkTest is Test {
    IPoolManagerV4 constant POOL_MANAGER = IPoolManagerV4(0x8366a39CC670B4001A1121B8F6A443A643e40951);
    address constant PROXY = 0x476F44b11F5C942c58f4c8E3d0300E5710743585;
    address constant ETH = address(0);
    address constant USDG = 0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168;
    address constant NVDA = 0xd0601CE157Db5bdC3162BbaC2a2C8aF5320D9EEC;
    /// @notice Chainlink "Robinhood NVDA / USD", Standard Proxy (config/robinhood-feeds.json).
    address constant NVDA_FEED = 0x379EC4f7C378F34a1B47E4F3cbeBCbAC3E8E9F15;

    /// @dev One config entry; fields in alphabetical order, as vm.parseJson returns them.
    struct FeedEntry {
        address feed;
        uint256 liveStaleness;
        string symbol;
        address token;
    }

    UniswapV4Adapter adapter;

    function setUp() public {
        string memory rpc = vm.envOr("ROBINHOOD_RPC", string(""));
        if (bytes(rpc).length == 0) {
            vm.skip(true);
            return;
        }
        vm.createSelectFork(rpc);
        adapter = new UniswapV4Adapter(address(this), POOL_MANAGER, IERC20(USDG));
        // NVDA's deepest route: USDG → ETH (0.05%) → NVDA (0.05%).
        IPoolManagerV4.PoolKey memory usdgEth = IPoolManagerV4.PoolKey(ETH, USDG, 500, 10, address(0));
        IPoolManagerV4.PoolKey memory ethNvda = IPoolManagerV4.PoolKey(ETH, NVDA, 500, 10, address(0));
        IPoolManagerV4.PoolKey[] memory path = new IPoolManagerV4.PoolKey[](2);
        (path[0], path[1]) = (usdgEth, ethNvda);
        bytes memory buyRoute = abi.encode(path);
        (path[0], path[1]) = (ethNvda, usdgEth);
        adapter.setRoute(NVDA, buyRoute, abi.encode(path));
    }

    function _buy(uint256 usdgIn, uint256 minOut) internal returns (uint256) {
        IERC20(USDG).approve(address(adapter), usdgIn);
        return adapter.buy(NVDA, usdgIn, minOut);
    }

    function test_fork_buyAndSellBackThroughEth_outputReturnsToTheCaller() public {
        deal(USDG, address(this), 1_000e6);
        uint256 out = _buy(25e6, 0);
        assertEq(IERC20(NVDA).balanceOf(address(this)), out, "output back to the caller");
        uint256 price = 25e6 * 1e18 / out;
        emit log_named_decimal_uint("NVDA price paid (USDG)", price, 6);
        assertGt(price, 50e6);
        assertLt(price, 500e6);
        assertEq(IERC20(USDG).balanceOf(address(adapter)), 0, "adapter keeps nothing");
        assertEq(IERC20(NVDA).balanceOf(address(adapter)), 0);

        IERC20(NVDA).approve(address(adapter), out);
        uint256 back = adapter.sell(NVDA, out, 0);
        emit log_named_decimal_uint("round trip back (USDG)", back, 6);
        assertGt(back, 24.75e6, "round trip costs under 1%");
    }

    function test_fork_belowMinOutIsGuardExceededWithTheVenuesAmount() public {
        deal(USDG, address(this), 1_000e6);
        uint256 out = _buy(25e6, 0);
        IERC20(USDG).approve(address(adapter), 25e6);
        vm.expectRevert();
        adapter.buy(NVDA, 25e6, out * 2);
    }

    function test_fork_onlyThePoolManagerCanCallBack_andOnlyTheOwnerSetsRoutes() public {
        vm.expectRevert(UniswapV4Adapter.OnlyPoolManager.selector);
        adapter.unlockCallback("");
        vm.prank(makeAddr("stranger"));
        vm.expectRevert();
        adapter.setRoute(NVDA, "", "");
    }

    /// @notice Every feed in config/robinhood-feeds.json, through a real TokenRegistry: priced, 18-decimal tokens,
    /// not paused, and updated within its measured live window or the weekend.
    function test_fork_everyConfiguredFeedQuotes() public {
        FeedEntry[] memory entries =
            abi.decode(vm.parseJson(vm.readFile("./config/robinhood-feeds.json"), ".feeds"), (FeedEntry[]));
        TokenRegistry.Seed[] memory seeds = new TokenRegistry.Seed[](entries.length);
        for (uint256 i; i < entries.length; i++) {
            // forge-lint: disable-next-line(unsafe-typecast)
            seeds[i] = TokenRegistry.Seed(
                entries[i].token, IAggregatorV3(entries[i].feed), uint32(entries[i].liveStaleness)
            );
        }
        TokenRegistry registry = new TokenRegistry(address(this), IERC20Metadata(USDG), seeds);
        for (uint256 i; i < entries.length; i++) {
            TokenRegistry.Quote memory q = registry.quote(entries[i].token);
            assertGt(q.price, 0, entries[i].symbol);
            assertEq(q.decimals, 18, entries[i].symbol);
            assertTrue(q.active, entries[i].symbol);
            assertLe(block.timestamp - q.updatedAt, 72 hours, entries[i].symbol);
        }
    }

    /// @notice The whole destination side with the real adapter and the real Chainlink NVDA feed: a leader buy
    /// copied into a full batch of ten vaults, then the exit. Measures real gas per callback; AlonqReactive.VAULT_GAS is set from it.
    function test_fork_fullBatchCopiesThroughRealPools() public {
        deal(USDG, address(this), 1_000e6);
        uint256 price = 25e6 * 1e18 / _buy(25e6, 0); // reference = what the pool charges now

        TokenRegistry.Seed[] memory seeds = new TokenRegistry.Seed[](1);
        seeds[0] = TokenRegistry.Seed(NVDA, IAggregatorV3(NVDA_FEED), 1 days); // the real Chainlink feed
        TokenRegistry registry = new TokenRegistry(address(this), IERC20Metadata(USDG), seeds);
        emit log_named_decimal_uint("Chainlink NVDA", registry.quote(NVDA).price, 6);
        emit log_named_decimal_uint("pool NVDA (paid)", price, 6);
        AlonqConfig config = new AlonqConfig(address(this), IAggregatorV3(address(0)));
        EligibilityRegistry elig = new EligibilityRegistry(address(this), 1, new bytes2[](0));
        LeaderRegistry leaders = new LeaderRegistry();
        address rc = makeAddr("alonqReactive");
        AlonqExecutor executor = new AlonqExecutor(IPayable(payable(PROXY)), rc, registry, leaders);
        AlonqVaultFactory factory =
            new AlonqVaultFactory(executor, registry, config, elig, IERC20(USDG), adapter);
        executor.setFactory(address(factory));
        address leader = makeAddr("leader");
        vm.prank(leader);
        leaders.list("Ada", "@ada", 0);

        Rules memory r = Rules({
            copyBps: 1000,
            maxPerStockBps: 4000,
            weekdayGuardBps: 100,
            offHoursGuardBps: 200,
            followSells: true,
            maxPerTradeUsd: 25e6,
            stopLossFloorUsd: 0,
            minTradeUsd: 5e6,
            minLeaderTradeUsd: 0
        });
        AlonqVault[] memory vaults = new AlonqVault[](10);
        for (uint256 i; i < 10; i++) {
            vaults[i] = _vault(factory, elig, leader, r, string.concat("f", vm.toString(i)));
        }

        LeaderTrade memory t = LeaderTrade(1, leader, NVDA, true, 1e18, bytes32(0), block.number, 0, 1); // origin log 1
        vm.prank(PROXY);
        uint256 g = gasleft();
        executor.onLeaderTrade(rc, t, 0, 10, 10);
        uint256 used = g - gasleft();
        emit log_named_uint("callback gas: 10 real buys", used);
        emit log_named_uint("per vault (real v4 route)", used / 10);
        for (uint256 i; i < 10; i++) {
            assertGt(IERC20(NVDA).balanceOf(address(vaults[i])), 0, "vault copied the buy");
        }

        t = LeaderTrade(2, leader, NVDA, false, 1e18, bytes32(0), block.number, 0, 2); // origin log 2: another trade
        vm.prank(PROXY);
        g = gasleft();
        executor.onLeaderTrade(rc, t, 0, 10, 10);
        emit log_named_uint("callback gas: 10 real sells", g - gasleft());
        for (uint256 i; i < 10; i++) {
            assertEq(IERC20(NVDA).balanceOf(address(vaults[i])), 0, "vault copied the exit");
            assertGt(IERC20(USDG).balanceOf(address(vaults[i])), 99e6, "back in USDG, minus pool fees");
        }
    }

    function _vault(
        AlonqVaultFactory factory,
        EligibilityRegistry elig,
        address leader,
        Rules memory r,
        string memory name
    ) internal returns (AlonqVault) {
        (address owner, uint256 pk) = makeAddrAndKey(name);
        EligibilityRegistry.Attestation memory a =
            EligibilityRegistry.Attestation(owner, "DE", true, 1, uint64(block.timestamp));
        (uint8 v, bytes32 rr, bytes32 s) = vm.sign(pk, elig.digest(a));
        deal(USDG, owner, 100e6);
        vm.startPrank(owner);
        IERC20(USDG).approve(address(factory), 100e6);
        address vault = factory.createVault(leader, r, 100e6, abi.encode(a, abi.encodePacked(rr, s, v)));
        vm.stopPrank();
        return AlonqVault(vault);
    }
}
