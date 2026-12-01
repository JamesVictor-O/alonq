// SPDX-License-Identifier: MIT
pragma solidity ^0.8.29;

import { Vm, console } from "forge-std/Test.sol";
import { IERC20 } from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import { ISystemContract } from "reactive-lib/interfaces/ISystemContract.sol";
import { AlonqVault } from "../src/AlonqVault.sol";
import { AlonqExecutor } from "../src/AlonqExecutor.sol";
import { IAggregatorV3 } from "../src/interfaces/IAggregatorV3.sol";
import { MockStockToken } from "../src/dev/MockStockToken.sol";
import { MockFeed } from "../src/dev/MockFeed.sol";
import { AlonqGas } from "../src/libraries/AlonqGas.sol";
import { Rules, LeaderTrade, SkipReason } from "../src/libraries/AlonqTypes.sol";
import { Fixture } from "./utils/Fixture.sol";
import { Relay } from "./utils/MockSystem.sol";

/// @dev Stands in for a vault that burns all the gas it's given, whatever is called.
contract Burner {
    fallback() external {
        while (true) { }
    }
}

/// @dev Stands in for a vault that reverts.
contract Reverter {
    error Broken();

    fallback() external {
        revert Broken();
    }
}

/// @dev Stands in for a vault that uses its whole allocation and still returns normally, recording what it got.
contract GasProbe {
    uint256 public received;

    fallback() external {
        uint256 g = gasleft();
        received = g;
        while (gasleft() > 8000) { }
        assembly {
            mstore(0, 0)
            return(0, 32) // Outcome.Copied
        }
    }
}

/// @notice Copied buys at scale: the per-vault budget (AlonqGas.COPY_VAULT_GAS, 1.1M), the 5-vault callback
/// (5.75M) after the callback proxy's withholding, and batch isolation. From cold state, through the real callback
/// path. Mock tokens and feeds cost slightly more per read than the real ones; real swaps cost more than mock ones,
/// which test/fork/CopyGas.fork.t.sol measures with real Robinhood tokens, feeds and Uniswap v4 pools.
contract CopyGasTest is Fixture {
    /// @dev Robinhood Chain's callback proxy: _extraGas 80k + _maxChargeGas 50k, read onchain.
    uint256 internal constant PROXY_WITHHOLD = 130_000;

    MockStockToken[] internal toks;
    MockFeed[] internal feeds;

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

    /// @dev A vault holding `held` positions ($200 each). With `floor`, its stop-loss is on (far below its value),
    /// so every copy also runs the stop-loss check after the trade.
    function _vault(string memory name, uint256 held, bool floor) internal returns (AlonqVault vault) {
        Rules memory r = _rules();
        r.maxPerTradeUsd = 1000e6;
        r.maxPerStockBps = 10_000;
        r.stopLossFloorUsd = floor ? 1e6 : 0;
        vault = _newVault(name, 100_000e6, r);
        // These tests build large positions fast to measure gas, not the rolling limits (test/CopyLimits.t.sol).
        vm.prank(makeAddr(name));
        vault.setLimits(type(uint128).max, 1_000_000);
        for (uint256 i; i < held; i++) {
            LeaderTrade memory t = _trade(address(toks[i]), true, 1e18, i + 1);
            vm.prank(address(executor));
            vault.copy(t, 2000e6);
        }
        assertEq(vault.positions().length, held);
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

    /// @dev The leader buys; deliver the first copy callback as Robinhood's proxy does (its limit less 130k).
    function _deliverBuy() internal returns (bool ok, uint256 used, uint256 limit, Vm.Log[] memory logs) {
        _leaderBuys(address(nvda), 20e18);
        ISystemContract.CallbackConfiguration_V_1_0 memory c = sys.callbackAt(delivered);
        delivered = sys.callbacks();
        limit = c.gasLimit;
        _cold();
        vm.recordLogs();
        vm.prank(PROXY);
        uint256 g = gasleft();
        (ok,) = c.recipient.call{ gas: c.gasLimit - PROXY_WITHHOLD }(Relay.inject(c.payload, address(rc)));
        used = g - gasleft();
        logs = vm.getRecordedLogs();
    }

    function _failed(Vm.Log[] memory logs, address vault) internal pure returns (bool) {
        for (uint256 i; i < logs.length; i++) {
            if (
                logs[i].topics[0] == AlonqExecutor.CopyFailed.selector
                    && address(uint160(uint256(logs[i].topics[1]))) == vault
            ) {
                return true;
            }
        }
        return false;
    }

    // ===================================================================== configuration

    function test_bothSidesCompileTheSameBudget() public view {
        assertEq(executor.VAULT_GAS(), AlonqGas.COPY_VAULT_GAS);
        assertEq(executor.VAULT_GAS(), 1_500_000);
        assertEq(rc.VAULT_GAS(), executor.VAULT_GAS());
        assertEq(rc.CALLBACK_OVERHEAD(), AlonqGas.COPY_CALLBACK_OVERHEAD);
        assertEq(rc.CALLBACK_OVERHEAD(), 350_000);
        assertEq(rc.MAX_BATCH(), AlonqGas.MAX_COPY_BATCH);
        assertEq(rc.batchSize(), 4);
        assertEq(rc.callbackGas(4), 6_350_000, "a full copy callback");
        assertEq(executor.SWEEP_VAULT_GAS(), 1_500_000, "the sweep keeps its budget");
        assertEq(executor.SWEEP_BATCH(), 4);
        assertEq(rc.SWEEP_CALLBACK_GAS(), 7_000_000);
    }

    function test_theOwnerCantSetAnUnverifiedBatch() public {
        vm.expectRevert(bytes4(keccak256("InvalidBatch()")));
        rc.setBatchSize(5);
        rc.setBatchSize(3); // smaller is fine
        assertEq(rc.callbackGas(3), 350_000 + 3 * 1_500_000);
    }

    // ============================================================ copied buys by position count

    function test_copiedBuyGas_byPositions_stopLossOffAndOn() public {
        _tokens(32);
        uint256[5] memory counts = [uint256(1), 8, 16, 24, 32];
        uint256 worst;
        for (uint256 f; f < 2; f++) {
            for (uint256 k; k < counts.length; k++) {
                AlonqVault vault = _vault(string.concat("b", vm.toString(f * 10 + k)), counts[k], f == 1);
                LeaderTrade memory t = _trade(address(nvda), true, 1e18, 5000 + f * 10 + k);
                _cold();
                vm.prank(address(executor));
                uint256 g = gasleft();
                vault.copy{ gas: 5_000_000 }(t, 3628e6);
                uint256 used = g - gasleft();
                assertGt(nvda.balanceOf(address(vault)), 0, "bought");
                if (used > worst) worst = used;
                console.log(
                    string.concat(
                        "copied buy, positions ",
                        vm.toString(counts[k]),
                        f == 1 ? ", stop-loss on" : ", stop-loss off"
                    ),
                    used
                );
            }
        }
        assertLt(worst, executor.VAULT_GAS(), "every case fits the per-vault budget");
        console.log("worst (mock swap)", worst);
    }

    // ============================================================== the whole copy callback

    /// Four followers, each holding every listed token with the stop-loss on: the heaviest real batch.
    function test_aFullBatchOf32PositionVaultsAllCopy() public {
        _tokens(32);
        AlonqVault[] memory vs = new AlonqVault[](4);
        for (uint256 i; i < 4; i++) {
            vs[i] = _vault(string.concat("v", vm.toString(i)), 32, true);
        }
        (bool ok, uint256 used, uint256 limit, Vm.Log[] memory logs) = _deliverBuy();
        assertTrue(ok);
        for (uint256 i; i < 4; i++) {
            assertFalse(_failed(logs, address(vs[i])));
            assertGt(nvda.balanceOf(address(vs[i])), 0, "copied");
        }
        console.log("4 vaults x 32 positions, stop-loss on: callback gas", used);
        console.log("  of", limit - PROXY_WITHHOLD);
    }

    /// The forwarding worst case: all four vaults use their whole 1.5M, and each one really received it.
    function test_fourVaultsEachGetTheirFullBudget_evenWhenAllUseIt() public {
        AlonqVault[] memory vs = new AlonqVault[](4);
        for (uint256 i; i < 4; i++) {
            vs[i] = _newVault(string.concat("p", vm.toString(i)), 100e6, _rules());
            vm.etch(address(vs[i]), address(new GasProbe()).code);
        }
        (bool ok, uint256 used, uint256 limit,) = _deliverBuy();
        assertTrue(ok, "the callback completes");
        uint256 sum;
        for (uint256 i; i < 4; i++) {
            uint256 got = GasProbe(payable(address(vs[i]))).received();
            assertGe(got, executor.VAULT_GAS() - 2_000, "the full allocation, less the call's own cost");
            sum += got;
        }
        uint256 available = limit - PROXY_WITHHOLD;
        console.log("4 vaults using their full 1.5M: callback gas", used);
        console.log("  executor's own gas (auth, valuation, copy records, events)", used - sum);
        console.log("  available after the proxy's 130k", available);
        console.log("  margin", available - used);
    }

    /// Every vault reverts after burning its budget: the callback still completes and reports each one.
    function test_allFourBurnTheirBudget_theCallbackStillCompletes() public {
        AlonqVault[] memory vs = new AlonqVault[](4);
        for (uint256 i; i < 4; i++) {
            vs[i] = _newVault(string.concat("w", vm.toString(i)), 100e6, _rules());
            vm.etch(address(vs[i]), address(new Burner()).code);
        }
        (bool ok, uint256 used, uint256 limit, Vm.Log[] memory logs) = _deliverBuy();
        assertTrue(ok);
        for (uint256 i; i < 4; i++) {
            assertTrue(_failed(logs, address(vs[i])));
        }
        console.log("4 vaults burning 1.5M and reverting: callback gas", used);
        console.log("  of", limit - PROXY_WITHHOLD);
    }

    /// A mixed batch: one reverts, one burns its budget, one fails during its own checks before any swap, one copies.
    /// Failures are reported with the reason and revert data; nobody's funds move on failure.
    function test_aMixedBatch_failuresAreIsolatedAndSpendNothing() public {
        _tokens(8);
        AlonqVault good = _vault("good", 8, true);
        AlonqVault reverter = _vault("reverter", 0, false);
        AlonqVault burner = _vault("burner", 0, false);
        AlonqVault preSwap = _vault("preSwap", 8, false);
        vm.etch(address(reverter), address(new Reverter()).code);
        vm.etch(address(burner), address(new Burner()).code);
        vm.mockCallRevert(
            address(toks[3]),
            abi.encodeCall(IERC20.balanceOf, (address(preSwap))),
            abi.encodeWithSignature("X()")
        );
        uint256 cash = usdg.balanceOf(address(preSwap));

        (bool ok,,, Vm.Log[] memory logs) = _deliverBuy();
        assertTrue(ok);
        assertTrue(_failed(logs, address(reverter)));
        assertTrue(_failed(logs, address(burner)));
        assertTrue(_failed(logs, address(preSwap)));
        assertEq(usdg.balanceOf(address(preSwap)), cash, "a failed copy spends nothing");
        assertEq(nvda.balanceOf(address(preSwap)), 0);
        assertGt(nvda.balanceOf(address(good)), 0, "the other copies");

        for (uint256 i; i < logs.length; i++) {
            if (logs[i].topics[0] != AlonqExecutor.CopyFailed.selector) continue;
            (, bool isBuy, SkipReason reason,, bytes memory err) =
                abi.decode(logs[i].data, (address, bool, SkipReason, bytes32, bytes));
            assertTrue(isBuy);
            assertEq(uint8(reason), uint8(SkipReason.ExecutionFailed));
            if (address(uint160(uint256(logs[i].topics[1]))) == address(reverter)) {
                assertEq(bytes4(err), Reverter.Broken.selector, "the revert data is kept for diagnosis");
            }
        }
    }

    /// Parallel batches partition the followers: no follower is in two batches of the same trade.
    function test_parallelBatchesNeverOverlap() public {
        AlonqVault[] memory vs = _vaults(23);
        _leaderBuys(address(nvda), 20e18);
        assertEq(sys.callbacks(), 6);
        _relayAll();
        for (uint256 i; i < vs.length; i++) {
            assertEq(
                nvda.balanceOf(address(vs[i])), nvda.balanceOf(address(vs[0])), "each follower copied once"
            );
        }
    }
}
