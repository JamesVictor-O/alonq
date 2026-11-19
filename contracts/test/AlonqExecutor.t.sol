// SPDX-License-Identifier: MIT
pragma solidity ^0.8.29;

import { Vm } from "forge-std/Vm.sol";
import { AbstractCallback } from "reactive-lib/base/AbstractCallback.sol";
import { AbstractPayer } from "reactive-lib/base/AbstractPayer.sol";
import { AlonqExecutor } from "../src/AlonqExecutor.sol";
import { AlonqVault } from "../src/AlonqVault.sol";
import { Fixture } from "./utils/Fixture.sol";

contract AlonqExecutorTest is Fixture {
    function _trade(bool isBuy, uint256 amount, uint256 id, uint256 cursor, uint256 planned) internal {
        vm.prank(PROXY);
        executor.onLeaderTrade(address(rc), leader, address(nvda), isBuy, amount, id, cursor, planned);
    }

    // ================================================================================== auth

    function test_onlyTheCallbackProxyCanCall() public {
        address stranger = makeAddr("stranger");
        vm.prank(stranger);
        vm.expectRevert(abi.encodeWithSelector(AbstractPayer.NotAuthorized.selector, stranger, PROXY));
        executor.onLeaderTrade(address(rc), leader, address(nvda), true, 1e18, 1, 0, 8);
    }

    function test_onlyTheAlonqReactiveContractIsAccepted() public {
        address impostor = makeAddr("impostor");
        vm.prank(PROXY);
        vm.expectRevert(
            abi.encodeWithSelector(AbstractCallback.CallbackNotAuthorized.selector, impostor, address(rc))
        );
        executor.onLeaderTrade(impostor, leader, address(nvda), true, 1e18, 1, 0, 8);
        vm.prank(PROXY);
        vm.expectRevert(
            abi.encodeWithSelector(AbstractCallback.CallbackNotAuthorized.selector, impostor, address(rc))
        );
        executor.onCronSweep(impostor, 0);
    }

    // ================================================================================== valuation

    function test_buyIsValuedAtTheReferencePrice() public {
        _vaults(1);
        vm.expectEmit(address(executor));
        emit AlonqExecutor.TradeProcessed(1, leader, 0, 1, 2 * NVDA_PRICE);
        _trade(true, 2e18, 1, 0, 8); // 2 NVDA = $362.80
    }

    function test_sellIsTheFractionOfTheLeadersPositionSold() public {
        _vaults(1);
        nvda.mint(leader, 3e18); // left after selling 1: they held 4, sold 25%
        vm.expectEmit(address(executor));
        emit AlonqExecutor.TradeProcessed(1, leader, 0, 1, 0.25e18);
        _trade(false, 1e18, 1, 0, 8);
    }

    function test_fullExitIsOneHundredPercent() public {
        _vaults(1);
        vm.expectEmit(address(executor));
        emit AlonqExecutor.TradeProcessed(1, leader, 0, 1, 1e18);
        _trade(false, 5e18, 1, 0, 8);
    }

    // ================================================================================== batches

    function test_aBatchCoversEightFollowersFromTheCursor() public {
        AlonqVault[] memory v = _vaults(10);
        _trade(true, 1e18, 1, 8, 16); // second batch: followers 8 and 9
        assertEq(nvda.balanceOf(address(v[7])), 0);
        assertGt(nvda.balanceOf(address(v[8])), 0);
        assertGt(nvda.balanceOf(address(v[9])), 0);
    }

    function test_onlyTheBatchReachingThePlanAsksForMore() public {
        _vaults(10);
        // Planned 8 (one batch) but there are 10 followers: ask for the rest.
        vm.expectEmit(address(executor));
        emit AlonqExecutor.BatchPending(1, leader, 8);
        _trade(true, 1e18, 1, 0, 8);

        // Planned 16 (two parallel batches): the first batch must not also ask.
        vm.recordLogs();
        _trade(true, 1e18, 2, 0, 16);
        bytes32 pending = keccak256("BatchPending(uint256,address,uint256)");
        assertEq(_count(pending), 0, "no duplicate continuation");
    }

    function test_oneBrokenVaultDoesNotBlockTheBatch() public {
        AlonqVault[] memory v = _vaults(3);
        vm.etch(address(v[0]), hex"fe"); // vault 0 now always reverts
        _trade(true, 1e18, 1, 0, 8);
        assertGt(nvda.balanceOf(address(v[1])), 0);
        assertGt(nvda.balanceOf(address(v[2])), 0);
    }

    // ================================================================================== followers

    function test_unfollowSwapsAndPops() public {
        AlonqVault[] memory v = _vaults(3);
        vm.prank(v[1].owner());
        v[1].unfollow();
        assertEq(executor.followerCount(leader), 2);
        address[] memory list = executor.followersOf(leader, 0, 10);
        assertEq(list[0], address(v[0]));
        assertEq(list[1], address(v[2]));
        assertEq(executor.leaderOf(address(v[1])), address(0));

        // The moved vault can still unfollow cleanly.
        vm.prank(v[2].owner());
        v[2].unfollow();
        assertEq(executor.followerCount(leader), 1);
    }

    function test_followerCountIsAnnounced() public {
        address owner = makeAddr("owner");
        usdg.mint(owner, 100e6);
        vm.startPrank(owner);
        usdg.approve(address(factory), 100e6);
        vm.expectEmit(address(executor));
        emit AlonqExecutor.FollowerCountChanged(leader, 1);
        factory.createVault(leader, _rules(), 100e6);
        vm.stopPrank();
    }

    function test_onlyVaultsChangeFollowerLists() public {
        vm.expectRevert(AlonqExecutor.OnlyVault.selector);
        executor.addFollower(leader);
        vm.expectRevert(AlonqExecutor.OnlyVault.selector);
        executor.removeFollower(leader);
    }

    function test_onlyTheFactoryRegistersVaults() public {
        vm.expectRevert(AlonqExecutor.OnlyFactory.selector);
        executor.registerVault(makeAddr("fake"));
    }

    function test_factoryIsSetOnce() public {
        vm.expectRevert(AlonqExecutor.FactoryAlreadySet.selector);
        executor.setFactory(makeAddr("other"));
        vm.prank(makeAddr("stranger"));
        vm.expectRevert(AlonqExecutor.OnlyDeployer.selector);
        executor.setFactory(makeAddr("other"));
    }

    // ================================================================================== fees

    function test_deployerCanWithdrawSpareCallbackFees() public {
        address payable to = payable(makeAddr("treasury"));
        executor.withdrawFees(to, 0.4 ether);
        assertEq(to.balance, 0.4 ether);
        vm.prank(makeAddr("stranger"));
        vm.expectRevert(AlonqExecutor.OnlyDeployer.selector);
        executor.withdrawFees(to, 0.1 ether);
    }

    // ================================================================================== sweeps

    function test_sweepContinuesPastOneBatch() public {
        _vaults(17);
        vm.expectEmit(address(executor));
        emit AlonqExecutor.SweepPending(16);
        vm.prank(PROXY);
        executor.onCronSweep(address(rc), 0);

        vm.recordLogs();
        vm.prank(PROXY);
        executor.onCronSweep(address(rc), 16);
        assertEq(_count(keccak256("SweepPending(uint256)")), 0);
    }

    /// @dev Count recorded logs with `topic0` (drains the recorder, so call once per recording).
    function _count(bytes32 topic0) internal view returns (uint256 n) {
        Vm.Log[] memory logs = vm.getRecordedLogs();
        for (uint256 i; i < logs.length; i++) {
            if (logs[i].topics.length > 0 && logs[i].topics[0] == topic0) n++;
        }
    }
}
