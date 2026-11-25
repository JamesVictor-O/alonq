// SPDX-License-Identifier: MIT
pragma solidity ^0.8.29;

import { AbstractCallback } from "reactive-lib/base/AbstractCallback.sol";
import { AbstractPayer } from "reactive-lib/base/AbstractPayer.sol";
import { AlonqExecutor } from "../src/AlonqExecutor.sol";
import { AlonqVault } from "../src/AlonqVault.sol";
import { LeaderTrade, SkipReason } from "../src/libraries/AlonqTypes.sol";
import { Fixture } from "./utils/Fixture.sol";

contract AlonqExecutorTest is Fixture {
    function _call(LeaderTrade memory t, uint256 cursor, uint256 count, uint256 planned) internal {
        vm.prank(PROXY);
        executor.onLeaderTrade(address(rc), t, cursor, count, planned);
    }

    // ================================================================================== auth

    function test_onlyTheCallbackProxyCanStartATrade() public {
        LeaderTrade memory t = _trade(address(nvda), true, 1e18, 1);
        vm.prank(stranger);
        vm.expectRevert(abi.encodeWithSelector(AbstractPayer.NotAuthorized.selector, stranger, PROXY));
        executor.onLeaderTrade(address(rc), t, 0, 10, 10);
    }

    function test_onlyTheAlonqReactiveContractIsAccepted() public {
        LeaderTrade memory t = _trade(address(nvda), true, 1e18, 1);
        vm.prank(PROXY);
        vm.expectRevert(
            abi.encodeWithSelector(AbstractCallback.CallbackNotAuthorized.selector, stranger, address(rc))
        );
        executor.onLeaderTrade(stranger, t, 0, 10, 10);
        vm.prank(PROXY);
        vm.expectRevert(
            abi.encodeWithSelector(AbstractCallback.CallbackNotAuthorized.selector, stranger, address(rc))
        );
        executor.onCronSweep(stranger, 0);
    }

    function test_checkStopLossOnlyForRealVaults() public {
        vm.expectRevert(AlonqExecutor.NotAVault.selector);
        executor.checkStopLoss(stranger);
    }

    // ================================================================================== valuation

    function test_aBuyIsValuedInUsdAtTheFeedPrice_whateverTheLeaderPaidWith() public {
        _vaults(1);
        vm.expectEmit(address(executor));
        emit AlonqExecutor.TradeProcessed(
            1, leader, address(nvda), true, 2e18, 2 * NVDA_PRICE, ORIGIN_TX, 0, 1
        );
        _call(_trade(address(nvda), true, 2e18, 1), 0, 10, 10); // 2 NVDA = $362.80
    }

    function test_aSellIsTheFractionOfThePositionFromTheBalanceAfter() public {
        _vaults(1);
        nvda.mint(leader, 3e18); // what's left after selling 1: they held 4 and sold 25%
        vm.expectEmit(address(executor));
        emit AlonqExecutor.TradeProcessed(1, leader, address(nvda), false, 1e18, 0.25e18, ORIGIN_TX, 0, 1);
        _call(_trade(address(nvda), false, 1e18, 1), 0, 10, 10);
    }

    // ================================================================================== batches

    function test_oneFailingVaultDoesntBlockTheOthers() public {
        AlonqVault[] memory v = _vaults(3);
        vm.mockCallRevert(address(v[1]), abi.encodeWithSelector(AlonqVault.copy.selector), "boom");
        vm.expectEmit(true, true, true, false, address(executor));
        emit AlonqExecutor.CopyFailed(
            address(v[1]), 1, leader, address(nvda), true, SkipReason.ExecutionFailed, ORIGIN_TX, ""
        );
        _call(_trade(address(nvda), true, 2e18, 1), 0, 10, 10);
        assertGt(nvda.balanceOf(address(v[0])), 0);
        assertEq(nvda.balanceOf(address(v[1])), 0);
        assertGt(nvda.balanceOf(address(v[2])), 0);
    }

    function test_batchPendingWhenMoreFollowersThanPlanned() public {
        _vaults(12);
        vm.expectEmit(address(executor));
        emit AlonqExecutor.BatchPending(1, leader, 10);
        _call(_trade(address(nvda), true, 1e18, 1), 0, 10, 10);
    }

    // ================================================================================== funding

    function test_fundingViewsAndEvents() public {
        vm.deal(address(this), 1 ether);
        vm.expectEmit(address(executor));
        emit AlonqExecutor.Funded(address(this), 0.5 ether, 1.5 ether);
        (bool ok,) = address(executor).call{ value: 0.5 ether }("");
        assertTrue(ok);
        (uint256 balance, uint256 debt) = executor.funding();
        assertEq(balance, 1.5 ether);
        assertEq(debt, 0);
    }

    function test_onlyTheDeployerWithdrawsCallbackFees() public {
        vm.prank(stranger);
        vm.expectRevert(AlonqExecutor.OnlyDeployer.selector);
        executor.withdrawFees(payable(stranger), 0.1 ether);
    }
}
