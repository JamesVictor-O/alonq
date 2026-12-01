// SPDX-License-Identifier: MIT
pragma solidity ^0.8.29;

import { Vm, console } from "forge-std/Test.sol";
import { ISystemContract } from "reactive-lib/interfaces/ISystemContract.sol";
import { AlonqVault } from "../src/AlonqVault.sol";
import { AlonqExecutor } from "../src/AlonqExecutor.sol";
import { IAggregatorV3 } from "../src/interfaces/IAggregatorV3.sol";
import { MockStockToken } from "../src/dev/MockStockToken.sol";
import { MockFeed } from "../src/dev/MockFeed.sol";
import { Rules, LeaderTrade } from "../src/libraries/AlonqTypes.sol";
import { Fixture } from "./utils/Fixture.sol";
import { Relay } from "./utils/MockSystem.sol";

/// @dev Stands in for a vault whose maintain() burns all the gas it's given.
contract GasBurner {
    function maintain() external pure returns (bool) {
        while (true) { }
        return false;
    }
}

/// @notice Gas for the sweep (maintain() per vault, 4 vaults per callback), from cold state as in a real callback.
/// Copied buys are in test/CopyGas.t.sol. Mock tokens and feeds cost slightly more per read than the real ones (cold quote(): 35k mock
/// vs 33k on the real Robinhood tokens and Chainlink feeds); a real Uniswap v4 sale costs ~225k and a real copied
/// buy ~301k per vault (test/fork), more than the mock swaps here.
contract MaintainGasTest is Fixture {
    /// @dev What Robinhood Chain's callback proxy keeps back from each callback's gas limit (_extraGas 80k +
    /// _maxChargeGas 50k, read onchain).
    uint256 internal constant PROXY_WITHHOLD = 130_000;

    MockStockToken[] internal toks;
    MockFeed[] internal feeds;
    AlonqVault internal v;

    // ------------------------------------------------------------------------------------ helpers

    function _tokens(uint256 n) internal {
        for (uint256 i; i < n; i++) {
            MockStockToken t = new MockStockToken("T", "T");
            MockFeed f = new MockFeed(8, 100e8);
            registry.propose(address(t), IAggregatorV3(address(f)), 1 hours);
            adapter.setPoolPrice(address(t), 100e6);
            t.mint(address(adapter), 10_000_000e18);
            toks.push(t);
            feeds.push(f);
        }
        vm.warp(block.timestamp + 48 hours + 1);
        for (uint256 i; i < n; i++) {
            registry.activate(address(toks[i]));
            feeds[i].set(100e8);
        }
        nvdaFeed.set(nvdaFeed.answer());
        tslaFeed.set(tslaFeed.answer());
    }

    /// @dev A vault holding `held` of the tokens ($200 each), with half of each owed after failed sells.
    function _vault(string memory name, uint256 held, uint128 floor) internal returns (AlonqVault vault) {
        Rules memory r = _rules();
        r.maxPerTradeUsd = 1000e6;
        r.maxPerStockBps = 10_000;
        r.stopLossFloorUsd = floor;
        vault = _newVault(name, 100_000e6, r);
        // These tests build large positions fast to measure gas, not the rolling limits (test/CopyLimits.t.sol).
        vm.prank(makeAddr(name));
        vault.setLimits(type(uint128).max, 1_000_000);
        for (uint256 i; i < held; i++) {
            _copy(vault, address(toks[i]), true, 2000e6, i + 1);
        }
        adapter.setBroken(true);
        for (uint256 i; i < held; i++) {
            _copy(vault, address(toks[i]), false, 0.5e18, 1000 + i);
        }
        adapter.setBroken(false);
    }

    function _setup(uint256 n, uint128 floor) internal {
        _tokens(n);
        v = _vault("f", n, floor);
    }

    function _copy(AlonqVault vault, address token, bool isBuy, uint256 x, uint256 id) internal {
        LeaderTrade memory t = _trade(token, isBuy, 1e18, id);
        vm.prank(address(executor));
        vault.copy(t, x);
    }

    function _block(uint256 from, uint256 to) internal {
        for (uint256 i = from; i < to; i++) {
            toks[i].scheduleMultiplier(2e18, block.timestamp + 1 hours);
        }
    }

    function _crash(uint256 n) internal {
        for (uint256 i; i < n; i++) {
            feeds[i].set(90e8);
            adapter.setPoolPrice(address(toks[i]), 90e6);
        }
    }

    function _cold() internal {
        vm.cool(address(registry));
        vm.cool(address(config));
        vm.cool(address(sequencer));
        vm.cool(address(adapter));
        vm.cool(address(usdg));
        vm.cool(address(executor));
        vm.cool(address(nvda));
        vm.cool(address(nvdaFeed));
        for (uint256 i; i < toks.length; i++) {
            vm.cool(address(toks[i]));
            vm.cool(address(feeds[i]));
        }
        for (uint256 i; i < executor.vaultCount(); i++) {
            vm.cool(executor.allVaults(i));
        }
    }

    function _cap() internal pure returns (uint256) {
        return 1_500_000;
    }

    /// @dev One sweep's call for `v`, as the executor makes it: cold, capped at SWEEP_VAULT_GAS.
    function _maintain() internal returns (bool ok, uint256 used, uint256 skips) {
        uint256 budget = executor.SWEEP_VAULT_GAS(); // read first: a call here would use up the prank
        _cold();
        vm.recordLogs();
        vm.prank(address(executor));
        uint256 g = gasleft();
        (ok,) = address(v).call{ gas: budget }(abi.encodeCall(AlonqVault.maintain, ()));
        used = g - gasleft();
        Vm.Log[] memory logs = vm.getRecordedLogs();
        for (uint256 i; i < logs.length; i++) {
            if (logs[i].emitter == address(v) && logs[i].topics[0] == AlonqVault.Skipped.selector) skips++;
        }
    }

    /// @dev Deliver the latest requested callback the way Robinhood's proxy does: its gas limit less what the
    /// proxy keeps back. Returns whether it succeeded and the gas it used.
    function _deliverLast() internal returns (bool ok, uint256 used, uint256 limit) {
        ISystemContract.CallbackConfiguration_V_1_0 memory c = sys.lastCallback();
        delivered = sys.callbacks();
        limit = c.gasLimit;
        _cold();
        vm.prank(PROXY);
        uint256 g = gasleft();
        (ok,) = c.recipient.call{ gas: c.gasLimit - PROXY_WITHHOLD }(Relay.inject(c.payload, address(rc)));
        used = g - gasleft();
    }

    function _held() internal view returns (uint256) {
        return v.positions().length;
    }

    // ===================================================================== configuration

    function test_theSweepBudgetFitsTheCallback() public view {
        assertEq(executor.SWEEP_VAULT_GAS(), _cap());
        assertEq(executor.SWEEP_BATCH(), 4);
        // Each capped call needs 64/63 of its cap available; the proxy keeps 130k; the loop itself ~50k.
        uint256 need = PROXY_WITHHOLD + executor.SWEEP_BATCH() * executor.SWEEP_VAULT_GAS() * 64 / 63 + 50_000;
        assertLt(need, rc.SWEEP_CALLBACK_GAS(), "4 vaults at full budget fit one sweep callback");
        console.log("sweep callback: requested", rc.SWEEP_CALLBACK_GAS());
        console.log("  worst case needed", need);
    }

    // ============================================================== maintain() under the sweep budget

    function test_32BlockedPositions_fitTheBudget_andTheCursorReachesEveryOne() public {
        _setup(32, 0);
        _block(0, 32);
        uint256 reached;
        uint256 sweeps;
        uint256 worst;
        while (reached < 32) {
            (bool ok, uint256 used, uint256 skips) = _maintain();
            assertTrue(ok, "never out of gas");
            assertGt(skips, 0, "progress every sweep");
            if (used > worst) worst = used;
            reached += skips;
            sweeps++;
        }
        assertLe(worst, _cap());
        console.log("32 blocked owed sales: sweeps to reach all", sweeps);
        console.log("  worst gas per vault", worst);
    }

    function test_theCursorVisitsEveryTokenBeforeRepeatingOne() public {
        _setup(32, 0);
        _block(0, 32);
        bool[] memory seen = new bool[](32);
        uint256 distinct;
        uint256 budget = executor.SWEEP_VAULT_GAS();
        while (distinct < 32) {
            _cold();
            vm.recordLogs();
            vm.prank(address(executor));
            v.maintain{ gas: budget }();
            Vm.Log[] memory logs = vm.getRecordedLogs();
            // Until all 32 have been tried (a sweep with budget left wraps around and retries, once per call).
            for (uint256 i; i < logs.length && distinct < 32; i++) {
                if (logs[i].emitter != address(v) || logs[i].topics[0] != AlonqVault.Skipped.selector) {
                    continue;
                }
                address token = address(uint160(uint256(logs[i].topics[3])));
                for (uint256 k; k < 32; k++) {
                    if (address(toks[k]) != token) continue;
                    assertFalse(seen[k], "no token repeats before every token was tried");
                    seen[k] = true;
                    distinct++;
                }
            }
        }
    }

    function test_mixedBlockedAndSellablePositions_allSellableOnesSell() public {
        _setup(32, 0);
        _block(0, 24); // 24 blocked, 8 sellable after them
        uint256 sweeps;
        while (true) {
            bool done = true;
            for (uint256 i = 24; i < 32; i++) {
                if (v.owed(address(toks[i])) > 0) done = false;
            }
            if (done) break;
            (bool ok, uint256 used,) = _maintain();
            assertTrue(ok);
            assertLe(used, _cap());
            sweeps++;
            assertLt(sweeps, 40, "always progresses");
        }
        for (uint256 i; i < 24; i++) {
            assertGt(v.owed(address(toks[i])), 0, "blocked ones still owed");
        }
        console.log("8 sellable among 24 blocked: sweeps to sell them all", sweeps);
    }

    function test_stopLossDetectionWith32Positions() public {
        _setup(32, 99_990e6);
        _block(0, 32);
        for (uint256 i; i < 32; i++) {
            feeds[i].set(1e8); // crash: under the floor
        }
        (bool ok, uint256 used,) = _maintain();
        assertTrue(ok, "not out of gas");
        assertTrue(v.stopped(), "the stop-loss is recorded");
        console.log("stop-loss trigger, 32 positions all blocked", used);
    }

    function test_aStoppedVaultSellsEverythingAcrossSweeps() public {
        _setup(32, 99_990e6);
        _crash(32);
        uint256 sweeps;
        uint256 worst;
        while (_held() > 0) {
            (bool ok, uint256 used,) = _maintain();
            assertTrue(ok);
            assertTrue(v.stopped());
            if (used > worst) worst = used;
            sweeps++;
            assertLt(sweeps, 40, "always progresses");
        }
        console.log("stopped vault, 32 positions: sweeps to sell everything", sweeps);
        console.log("  worst gas per vault", worst);
    }

    function test_withAFloorSet_retriesStillGetBudget() public {
        _setup(16, 1e6); // floor far below: the check runs every sweep, the stop-loss doesn't fire
        _block(0, 16);
        (bool ok, uint256 used, uint256 skips) = _maintain();
        assertTrue(ok);
        assertGt(skips, 0, "owed sales are retried (none were at 450k)");
        console.log("floor set, 16 positions: owed sales checked in one sweep", skips);
        console.log("  gas", used);
    }

    // ============================================================== the whole sweep callback

    /// Four vaults per callback, one of them burning its whole budget: the others still run, and the callback
    /// fits its gas limit after the proxy's withholding.
    function test_aFourVaultSweepWithOneFailingVault() public {
        _tokens(32);
        AlonqVault[] memory vs = new AlonqVault[](4);
        for (uint256 i; i < 4; i++) {
            vs[i] = _vault(string.concat("v", vm.toString(i)), 32, 99_990e6);
        }
        vm.etch(address(vs[1]), address(new GasBurner()).code); // vault 1 fails, using all it's given
        for (uint256 i; i < 32; i++) {
            feeds[i].set(1e8); // every vault is under its floor
        }
        _cronTick();
        (bool ok, uint256 used, uint256 limit) = _deliverLast();
        assertTrue(ok, "the callback completes");
        assertTrue(vs[0].stopped() && vs[2].stopped() && vs[3].stopped(), "the other three ran");
        assertLe(used, limit - PROXY_WITHHOLD);
        console.log("4-vault sweep callback, one vault burning 1.5M: gas", used);
        console.log("  of", limit - PROXY_WITHHOLD);
    }

    /// The absolute worst case: all four vaults use their whole budget. The callback still completes.
    function test_aSweepCallbackWhereEveryVaultBurnsItsBudget() public {
        AlonqVault[] memory vs = new AlonqVault[](4);
        for (uint256 i; i < 4; i++) {
            vs[i] = _newVault(string.concat("w", vm.toString(i)), 100e6, _rules());
            vm.etch(address(vs[i]), address(new GasBurner()).code);
        }
        _cronTick();
        (bool ok, uint256 used, uint256 limit) = _deliverLast();
        assertTrue(ok, "the callback completes");
        assertLe(used, limit - PROXY_WITHHOLD);
        console.log("4-vault sweep callback, every vault burning 1.5M: gas", used);
        console.log("  of", limit - PROXY_WITHHOLD);
    }
}
