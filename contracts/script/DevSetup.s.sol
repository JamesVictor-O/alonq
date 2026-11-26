// SPDX-License-Identifier: MIT
pragma solidity ^0.8.29;

import { Script, console } from "forge-std/Script.sol";
import { IERC20 } from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import { LeaderRegistry } from "../src/LeaderRegistry.sol";
import { AlonqVaultFactory } from "../src/AlonqVaultFactory.sol";
import { Rules } from "../src/libraries/AlonqTypes.sol";
import { MockERC20 } from "../src/dev/MockERC20.sol";
import { EligibilityRegistry } from "../src/EligibilityRegistry.sol";

/// @notice Dev setup on Base Sepolia, after DeployDev: the leader opts in, the follower attests eligibility
/// (signed, as the app does) and creates two vaults; AlonqReactive subscribes to the leader on the first:
///   A: Balanced (copy 10% up to $25, 1% weekday / 2% off-hours guard, 40% per stock, $5 minimum);
///   B: the same with a 0.5% weekday guard, so a pool pushed 0.8% shows a PriceGuard skip in B but a copy in A.
///
///   forge script script/DevSetup.s.sol --rpc-url $BASE_SEPOLIA_RPC --broadcast
///
/// Env: PRIVATE_KEY (follower), LEADER_PRIVATE_KEY (default: PRIVATE_KEY).
contract DevSetup is Script {
    function run() external {
        uint256 followerPk = vm.envUint("PRIVATE_KEY");
        uint256 leaderPk = vm.envOr("LEADER_PRIVATE_KEY", followerPk);
        string memory json = vm.readFile("./deployments/dev-base-sepolia-lasna.json");
        MockERC20 usdg = MockERC20(vm.parseJsonAddress(json, ".usdg"));
        LeaderRegistry leaders = LeaderRegistry(vm.parseJsonAddress(json, ".leaderRegistry"));
        AlonqVaultFactory factory = AlonqVaultFactory(vm.parseJsonAddress(json, ".factory"));
        EligibilityRegistry elig = EligibilityRegistry(vm.parseJsonAddress(json, ".eligibility"));
        address leader = vm.addr(leaderPk);
        address follower = vm.addr(followerPk);

        vm.startBroadcast(leaderPk);
        if (!leaders.isListed(leader)) leaders.list("Ada (dev leader)", "@ada", 0);
        usdg.mint(leader, 10_000e6); // to trade with
        vm.stopBroadcast();

        Rules memory a = Rules({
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
        Rules memory b = Rules({
            copyBps: 1000,
            maxPerStockBps: 4000,
            weekdayGuardBps: 50,
            offHoursGuardBps: 200,
            followSells: true,
            maxPerTradeUsd: 25e6,
            stopLossFloorUsd: 0,
            minTradeUsd: 5e6,
            minLeaderTradeUsd: 0
        });

        bytes memory eligibility = _eligibility(elig, followerPk);

        vm.startBroadcast(followerPk);
        usdg.mint(follower, 200e6);
        IERC20(address(usdg)).approve(address(factory), 200e6);
        address vaultA = factory.createVault(leader, a, 100e6, eligibility);
        address vaultB = factory.createVault(leader, b, 100e6, "");
        vm.stopBroadcast();

        vm.serializeAddress("vaults", "leader", leader);
        vm.serializeAddress("vaults", "vaultA", vaultA);
        string memory out = vm.serializeAddress("vaults", "vaultB", vaultB);
        vm.writeJson(out, "./deployments/dev-vaults.json");
        console.log("Leader                    ", leader);
        console.log("Vault A (weekday guard 1%)  ", vaultA);
        console.log("Vault B (weekday guard 0.5%)", vaultB);
    }

    /// @dev The follower's signed attestation, as the app makes it (empty if already eligible).
    function _eligibility(EligibilityRegistry elig, uint256 pk) internal view returns (bytes memory) {
        address follower = vm.addr(pk);
        if (elig.isEligible(follower)) return "";
        EligibilityRegistry.Attestation memory att = EligibilityRegistry.Attestation({
            wallet: follower,
            country: "DE",
            notUSPerson: true,
            termsVersion: elig.termsVersion(),
            issuedAt: uint64(block.timestamp)
        });
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(pk, elig.digest(att));
        return abi.encode(att, abi.encodePacked(r, s, v));
    }
}
