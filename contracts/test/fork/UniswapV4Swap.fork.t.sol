// SPDX-License-Identifier: MIT
pragma solidity ^0.8.29;

import { Test } from "forge-std/Test.sol";
import { IERC20 } from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import { IERC20Metadata } from "@openzeppelin/contracts/token/ERC20/extensions/IERC20Metadata.sol";
import { IPayable } from "reactive-lib/interfaces/IPayable.sol";
import { UniswapV4Swap } from "../../src/UniswapV4Swap.sol";
import { IAlonqSwap } from "../../src/interfaces/IAlonqSwap.sol";
import { IPoolManagerV4 } from "../../src/interfaces/IPoolManagerV4.sol";
import { AlonqExecutor } from "../../src/AlonqExecutor.sol";
import { AlonqVault } from "../../src/AlonqVault.sol";
import { AlonqVaultFactory } from "../../src/AlonqVaultFactory.sol";
import { TokenRegistry } from "../../src/TokenRegistry.sol";
import { LeaderRegistry } from "../../src/LeaderRegistry.sol";
import { Rules } from "../../src/libraries/AlonqTypes.sol";
import { MockFeed } from "../../src/dev/MockFeed.sol";

/// @notice Against a fork of Robinhood Chain mainnet: real PoolManager, real pools, real USDG and NVDA.
/// Skipped unless ROBINHOOD_RPC is set:
///   ROBINHOOD_RPC=https://rpc.mainnet.chain.robinhood.com forge test --match-path "test/fork/*" -vv
contract UniswapV4SwapForkTest is Test {
    IPoolManagerV4 constant POOL_MANAGER = IPoolManagerV4(0x8366a39CC670B4001A1121B8F6A443A643e40951);
    address constant PROXY = 0x476F44b11F5C942c58f4c8E3d0300E5710743585;
    address constant ETH = address(0);
    address constant USDG = 0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168;
    address constant NVDA = 0xd0601CE157Db5bdC3162BbaC2a2C8aF5320D9EEC;

    UniswapV4Swap adapter;
    bytes buyRoute; // USDG → ETH (0.05%) → NVDA (0.05%)
    bytes sellRoute; // NVDA → ETH → USDG

    function setUp() public {
        string memory rpc = vm.envOr("ROBINHOOD_RPC", string(""));
        if (bytes(rpc).length == 0) {
            vm.skip(true);
            return;
        }
        vm.createSelectFork(rpc);
        adapter = new UniswapV4Swap(POOL_MANAGER);

        IPoolManagerV4.PoolKey memory usdgEth = IPoolManagerV4.PoolKey(ETH, USDG, 500, 10, address(0));
        IPoolManagerV4.PoolKey memory ethNvda = IPoolManagerV4.PoolKey(ETH, NVDA, 500, 10, address(0));
        IPoolManagerV4.PoolKey[] memory path = new IPoolManagerV4.PoolKey[](2);
        (path[0], path[1]) = (usdgEth, ethNvda);
        buyRoute = abi.encode(path);
        (path[0], path[1]) = (ethNvda, usdgEth);
        sellRoute = abi.encode(path);
    }

    function _buy(uint256 usdgIn, uint256 minOut) internal returns (uint256) {
        IERC20(USDG).approve(address(adapter), usdgIn);
        return adapter.swapExactIn(USDG, NVDA, usdgIn, minOut, buyRoute, address(this));
    }

    function test_fork_buyAndSellBackThroughEth() public {
        deal(USDG, address(this), 1_000e6);
        uint256 out = _buy(25e6, 0);
        assertEq(IERC20(NVDA).balanceOf(address(this)), out, "output delivered to the recipient");
        uint256 price = 25e6 * 1e18 / out;
        emit log_named_decimal_uint("NVDA price paid (USDG)", price, 6);
        assertGt(price, 50e6);
        assertLt(price, 500e6);
        assertEq(IERC20(USDG).balanceOf(address(adapter)), 0, "adapter keeps nothing");
        assertEq(IERC20(NVDA).balanceOf(address(adapter)), 0);

        IERC20(NVDA).approve(address(adapter), out);
        uint256 back = adapter.swapExactIn(NVDA, USDG, out, 0, sellRoute, address(this));
        emit log_named_decimal_uint("round trip back (USDG)", back, 6);
        assertGt(back, 24.75e6, "round trip costs under 1%");
    }

    function test_fork_belowMinOutIsBandExceeded() public {
        deal(USDG, address(this), 1_000e6);
        uint256 out = _buy(25e6, 0);
        IERC20(USDG).approve(address(adapter), 25e6);
        vm.expectRevert(IAlonqSwap.BandExceeded.selector);
        adapter.swapExactIn(USDG, NVDA, 25e6, out * 2, buyRoute, address(this));
    }

    function test_fork_onlyThePoolManagerCanCallBack() public {
        vm.expectRevert(UniswapV4Swap.OnlyPoolManager.selector);
        adapter.unlockCallback("");
    }

    /// @notice The whole destination side with the real adapter: a leader buy copied into a full batch of
    /// eight vaults, then the exit. Measures real gas against the callback's limit.
    function test_fork_fullBatchCopiesThroughRealPools() public {
        deal(USDG, address(this), 1_000e6);
        uint256 price = 25e6 * 1e18 / _buy(25e6, 0); // reference = what the pool charges now

        // Chainlink's NVDA feed address on Robinhood Chain isn't confirmed yet: a mock feed at pool price.
        // casting to 'int256' is safe because a USDG price (6 decimals) * 100 is far below int256's range
        // forge-lint: disable-next-line(unsafe-typecast)
        int256 answer = int256(price * 100); // 6 → 8 decimals
        MockFeed feed = new MockFeed(8, answer);
        TokenRegistry registry =
            new TokenRegistry(address(this), IERC20Metadata(USDG), new TokenRegistry.Seed[](0));
        registry.propose(NVDA, feed, 1 days, buyRoute, sellRoute);
        vm.warp(block.timestamp + 48 hours);
        feed.set(answer);
        registry.activate(NVDA);

        LeaderRegistry leaders = new LeaderRegistry();
        address rc = makeAddr("alonqReactive");
        AlonqExecutor executor = new AlonqExecutor(IPayable(payable(PROXY)), rc, registry, leaders);
        AlonqVaultFactory factory =
            new AlonqVaultFactory(executor, registry, IERC20(USDG), IAlonqSwap(address(adapter)), 1e6);
        executor.setFactory(address(factory));
        address leader = makeAddr("leader");
        vm.prank(leader);
        leaders.list("Ada", "@ada", 0);

        Rules memory r = Rules(1000, 25e6, 100, 4000, 0, 0, 0);
        AlonqVault[] memory vaults = new AlonqVault[](8);
        for (uint256 i; i < 8; i++) {
            address owner = makeAddr(string.concat("f", vm.toString(i)));
            deal(USDG, owner, 100e6);
            vm.startPrank(owner);
            IERC20(USDG).approve(address(factory), 100e6);
            vaults[i] = AlonqVault(factory.createVault(leader, r, 100e6));
            vm.stopPrank();
        }

        // Leader buys 1 NVDA: each vault copies 10% of ~$price, capped at $25.
        vm.prank(PROXY);
        uint256 g = gasleft();
        executor.onLeaderTrade(rc, leader, NVDA, true, 1e18, 1, 0, 8);
        uint256 used = g - gasleft();
        emit log_named_uint("callback gas: 8 real buys", used);
        for (uint256 i; i < 8; i++) {
            assertGt(IERC20(NVDA).balanceOf(address(vaults[i])), 0, "vault copied the buy");
        }
        assertLt(used, 3_200_000, "fits AlonqReactive.TRADE_CALLBACK_GAS");

        // Leader exits fully: each vault sells everything.
        vm.prank(PROXY);
        g = gasleft();
        executor.onLeaderTrade(rc, leader, NVDA, false, 1e18, 2, 0, 8);
        emit log_named_uint("callback gas: 8 real sells", g - gasleft());
        for (uint256 i; i < 8; i++) {
            assertEq(IERC20(NVDA).balanceOf(address(vaults[i])), 0, "vault copied the exit");
            assertGt(IERC20(USDG).balanceOf(address(vaults[i])), 99e6, "back in USDG, minus pool fees");
        }
    }
}
