// SPDX-License-Identifier: MIT
pragma solidity ^0.8.29;

import { Script, console } from "forge-std/Script.sol";
import { IERC20 } from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import { LeaderRegistry } from "../src/LeaderRegistry.sol";
import { AlonqVaultFactory } from "../src/AlonqVaultFactory.sol";
import { Rules } from "../src/libraries/AlonqTypes.sol";
import { MockERC20 } from "../src/dev/MockERC20.sol";

/// @notice Dev setup on Base Sepolia, after DeployDev: the leader opts in (AlonqReactive subscribes to
/// their trades automatically via LeaderListed), and the follower creates two vaults:
///   A: the PRD defaults (copy 10% up to $25, band 1%, 40% per stock, skip when the market is closed);
///   B: the same with a tight 0.5% band, so a pushed pool shows a PriceBand skip in B but a copy in A.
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
        address leader = vm.addr(leaderPk);

        vm.startBroadcast(leaderPk);
        if (!leaders.isListed(leader)) leaders.list("Ada (dev leader)", "@ada", 0);
        usdg.mint(leader, 10_000e6); // to trade with
        vm.stopBroadcast();

        Rules memory a = Rules({
            copyBps: 1000,
            maxPerTrade: 25e6,
            bandBps: 100,
            maxTokenBps: 4000,
            stopFloor: 0,
            closedMode: 0,
            closedBandBps: 0
        });
        // A separate struct: `Rules memory b = a` would alias a, and change both vaults' band.
        Rules memory b = Rules({
            copyBps: a.copyBps,
            maxPerTrade: a.maxPerTrade,
            bandBps: 50,
            maxTokenBps: a.maxTokenBps,
            stopFloor: a.stopFloor,
            closedMode: a.closedMode,
            closedBandBps: a.closedBandBps
        });

        vm.startBroadcast(followerPk);
        usdg.mint(vm.addr(followerPk), 200e6);
        IERC20(address(usdg)).approve(address(factory), 200e6);
        address vaultA = factory.createVault(leader, a, 100e6);
        address vaultB = factory.createVault(leader, b, 100e6);
        vm.stopBroadcast();

        vm.serializeAddress("vaults", "leader", leader);
        vm.serializeAddress("vaults", "vaultA", vaultA);
        string memory out = vm.serializeAddress("vaults", "vaultB", vaultB);
        vm.writeJson(out, "./deployments/dev-vaults.json");
        console.log("Leader ", leader);
        console.log("Vault A (band 1%)  ", vaultA);
        console.log("Vault B (band 0.5%)", vaultB);
    }
}
