// SPDX-License-Identifier: MIT
pragma solidity ^0.8.29;

import { IERC20 } from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import { AlonqVault } from "../src/AlonqVault.sol";
import { AlonqExecutor } from "../src/AlonqExecutor.sol";
import { Rules, Mode, Outcome, LeaderTrade, AssetStatus } from "../src/libraries/AlonqTypes.sol";
import { Fixture } from "./utils/Fixture.sol";
import { Relay } from "./utils/MockSystem.sol";

/// @notice The follower owns the vault; everyone else's authority is narrow. Each test tries to cross a boundary.
///
/// Roles: the vault owner (everything about their vault); the executor (only `copy`, `checkStop`, `maintain`, each
/// bounded by the vault's own rules and checks, output always back to the vault); the executor's deployer
/// (`setFactory` once, `withdrawFees` of the executor's own ETH, `syncLeader`); the registry, config and adapter
/// owners (list or restrict tokens, fee and staleness caps, swap routes); the monitor key (restrict only); the
/// reactive contract and callback proxy (deliver callbacks to the executor only). Vaults are EIP-1167 clones of an
/// implementation with no upgrade path.
contract PermissionBoundariesTest is Fixture {
    uint256 internal constant ONE = 1e18;
    AlonqVault internal v;
    address internal owner;

    function setUp() public override {
        super.setUp();
        Rules memory r = _rules();
        r.maxPerTradeUsd = 100e6;
        v = _newVault("owner", 1000e6, r);
        owner = makeAddr("owner");
        _copy(true, 3628e6, 1); // the vault holds NVDA
    }

    function _copy(bool isBuy, uint256 x, uint256 id) internal returns (Outcome) {
        vm.prank(address(executor));
        return v.copy(_trade(address(nvda), isBuy, ONE, id), x);
    }

    /// @dev Every function only the owner may call, tried by `who`.
    function _ownerOnlyRefused(address who) internal {
        Rules memory r = _rules();
        vm.startPrank(who);
        vm.expectRevert(AlonqVault.NotOwner.selector);
        v.withdraw(IERC20(address(usdg)), 1);
        vm.expectRevert(AlonqVault.NotOwner.selector);
        v.withdraw(IERC20(address(nvda)), 1);
        vm.expectRevert(AlonqVault.NotOwner.selector);
        v.closeAndWithdraw();
        vm.expectRevert(AlonqVault.NotOwner.selector);
        v.setRules(r);
        vm.expectRevert(AlonqVault.NotOwner.selector);
        v.setMode(Mode.Active);
        vm.expectRevert(AlonqVault.NotOwner.selector);
        v.follow(stranger);
        vm.expectRevert(AlonqVault.NotOwner.selector);
        v.unfollow();
        vm.expectRevert(AlonqVault.NotOwner.selector);
        v.deposit(1);
        vm.stopPrank();
    }

    // -------------------------------------------------------------------------------- the executor

    function test_theExecutorCantWithdrawChangeRulesOrRetargetTheVault() public {
        _ownerOnlyRefused(address(executor));
        assertEq(v.owner(), owner);
    }

    function test_theExecutorsTradesHaveNoRecipient_outputAlwaysReturnsToTheVault() public {
        uint256 before = v.vaultValue();
        _copy(false, ONE / 2, 2); // a sell
        assertGt(usdg.balanceOf(address(v)), 0);
        assertEq(usdg.balanceOf(address(executor)), 0, "nothing reaches the executor");
        assertEq(nvda.balanceOf(address(executor)), 0);
        assertApproxEqRel(
            v.vaultValue(), before, 0.02e18, "value stays in the vault, less the guarded spread and fee"
        );
    }

    function test_theExecutorCantTradeArbitraryTokens() public {
        // An unlisted token can't be bought; a token the vault doesn't hold can't be sold; neither moves funds.
        uint256 cash = usdg.balanceOf(address(v));
        vm.startPrank(address(executor));
        assertEq(uint8(v.copy(_trade(address(weth), true, ONE, 9), 3628e6)), uint8(Outcome.Skipped));
        assertEq(uint8(v.copy(_trade(address(tsla), false, ONE, 10), ONE / 2)), uint8(Outcome.Skipped));
        vm.stopPrank();
        assertEq(usdg.balanceOf(address(v)), cash);
    }

    function test_theExecutorCantBypassThePriceGuard_orAnAssetRestriction() public {
        uint256 cash = usdg.balanceOf(address(v));
        adapter.setPoolPrice(address(nvda), NVDA_PRICE * 10_300 / 10_000); // a pumped pool
        assertEq(uint8(_copy(true, 3628e6, 3)), uint8(Outcome.Skipped));
        adapter.setPoolPrice(address(nvda), NVDA_PRICE);
        registry.restrict(address(nvda), AssetStatus.Halted, "TRADING_HALT");
        assertEq(uint8(_copy(true, 3628e6, 4)), uint8(Outcome.Skipped));
        assertEq(usdg.balanceOf(address(v)), cash, "neither spent anything");
    }

    function test_aCopyIsBoundedByTheOwnersRules_whateverTheTradeClaims() public {
        uint256 cash = usdg.balanceOf(address(v));
        _copy(true, 1_000_000_000e6, 5); // a forged billion-dollar leader buy
        assertLe(
            cash - usdg.balanceOf(address(v)),
            100e6 + 0.5e6,
            "at most the owner's per-trade cap, plus the capped fee"
        );
    }

    // ------------------------------------------------------------------------- other privileged roles

    function test_noAdminRoleHasAnyVaultAuthority() public {
        _ownerOnlyRefused(address(this)); // registry, config owner and the executor's deployer
        _ownerOnlyRefused(address(rc)); // the reactive contract
        _ownerOnlyRefused(PROXY); // the callback proxy
        _ownerOnlyRefused(address(factory));
        vm.startPrank(address(this));
        vm.expectRevert(AlonqVault.NotExecutor.selector);
        v.copy(_trade(address(nvda), true, ONE, 6), 3628e6);
        vm.expectRevert(AlonqVault.NotExecutor.selector);
        v.maintain();
        vm.stopPrank();
    }

    function test_theDeployerCantSwapInAnotherFactory_orTakeAnythingButTheExecutorsOwnEth() public {
        vm.expectRevert(AlonqExecutor.FactoryAlreadySet.selector);
        executor.setFactory(makeAddr("evil factory")); // so no rogue "vault" can be registered to follow
        uint256 vaultCash = usdg.balanceOf(address(v));
        address payable ops = payable(makeAddr("ops"));
        executor.withdrawFees(ops, 0.1 ether); // the executor's callback ETH only
        assertEq(ops.balance, 0.1 ether);
        assertEq(usdg.balanceOf(address(v)), vaultCash);
    }

    function test_onlyTheFactoryRegistersVaults_andOnlyVaultsJoinFollowerLists() public {
        vm.expectRevert(AlonqExecutor.OnlyFactory.selector);
        executor.registerVault(stranger);
        vm.prank(stranger);
        vm.expectRevert(AlonqExecutor.OnlyVault.selector);
        executor.addFollower(leader);
    }

    // ------------------------------------------------------------------- a compromised reactive contract

    /// The worst a compromised reactive contract (or anyone able to forge callbacks) can do: trigger copies that each
    /// pass the vault's own rules and price guard. It can't call the vault directly, name a recipient, or skip a check.
    function test_aForgedCallbackOnlyCausesRuleBoundCopies() public {
        vm.prank(address(rc));
        vm.expectRevert(AlonqVault.NotExecutor.selector);
        v.copy(_trade(address(nvda), true, ONE, 7), 3628e6);

        uint256 cash = usdg.balanceOf(address(v));
        LeaderTrade memory forged = _trade(address(nvda), true, 1_000_000 * ONE, 8);
        vm.prank(PROXY);
        (bool ok,) = address(executor)
            .call(
                Relay.inject(
                    abi.encodeCall(AlonqExecutor.onLeaderTrade, (address(0), forged, 0, 4, 4)), address(rc)
                )
            );
        assertTrue(ok);
        assertLe(cash - usdg.balanceOf(address(v)), 100e6 + 0.5e6, "one capped, guarded copy");
        vm.prank(owner);
        v.closeAndWithdraw(); // and the owner still takes everything out
        assertEq(usdg.balanceOf(address(v)), 0);
        assertEq(nvda.balanceOf(address(v)), 0);
    }

    // ---------------------------------------------------------------------------- the owner's control

    function test_theOwnerWithdrawsWhilePaused_andWhileStopped() public {
        vm.startPrank(owner);
        v.setMode(Mode.Paused);
        v.withdraw(IERC20(address(usdg)), 10e6);
        vm.stopPrank();
        Rules memory r = _rules();
        r.stopLossFloorUsd = 10_000e6; // above its value: the stop-loss fires
        vm.prank(owner);
        v.setRules(r);
        vm.prank(address(executor));
        v.checkStop();
        assertTrue(v.stopped());
        uint256 cash = usdg.balanceOf(address(v));
        vm.prank(owner);
        v.withdraw(IERC20(address(usdg)), cash);
        assertEq(usdg.balanceOf(address(v)), 0);
    }

    function test_theOwnerRevokesCopying_byUnfollowing() public {
        vm.recordLogs();
        vm.prank(owner);
        v.unfollow();
        _forwardLogs(address(executor));
        assertEq(executor.leaderOf(address(v)), address(0));
        uint256 held = nvda.balanceOf(address(v));
        _leaderBuys(address(nvda), 20 * ONE);
        _relayAll();
        assertEq(nvda.balanceOf(address(v)), held, "no longer copied");
    }

    // ------------------------------------------------------------------------------ no upgrade path

    function test_vaultsAreImmutableClones_ofAnImplementationNobodyCanInitialize() public {
        address impl = factory.IMPLEMENTATION();
        bytes memory code = address(v).code;
        assertEq(code.length, 45, "an EIP-1167 minimal proxy: no admin, no upgrade slot");
        address target;
        assembly {
            target := shr(96, mload(add(code, 42))) // 363d3d373d3d3d363d73 ‖ implementation ‖ …: byte 10 of the code
        }
        assertEq(target, impl);
        vm.expectRevert(AlonqVault.NotFactory.selector);
        AlonqVault(impl).initialize(stranger, leader, _rules(), 0);
        vm.prank(address(factory));
        vm.expectRevert(AlonqVault.AlreadyInitialized.selector);
        AlonqVault(impl).initialize(stranger, leader, _rules(), 0);
        vm.prank(address(factory));
        vm.expectRevert(AlonqVault.AlreadyInitialized.selector);
        v.initialize(stranger, leader, _rules(), 0);
    }
}
