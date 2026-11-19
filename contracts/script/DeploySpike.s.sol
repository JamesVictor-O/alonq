// SPDX-License-Identifier: MIT
pragma solidity ^0.8.29;

import { Script, console } from "forge-std/Script.sol";
import { IPayable } from "reactive-lib/interfaces/IPayable.sol";
import { AlonqReactive } from "../src/AlonqReactive.sol";
import { MockERC20 } from "../src/dev/MockERC20.sol";
import { MockVenue } from "../src/dev/MockVenue.sol";
import { SpikeReceiver } from "../src/dev/SpikeReceiver.sol";

/// @notice Phase 1.1: deploys the loop spike across two chains in one run.
///   Base Sepolia (origin + destination): mock USDG and NVDA, a fixed-price venue, SpikeReceiver.
///   Reactive Lasna: AlonqReactive watching the leader's NVDA transfers on Base Sepolia.
///
/// The receiver needs the reactive contract's address (to authenticate callbacks) and the reactive
/// contract needs the receiver's (to address callbacks), so the reactive address is predicted from
/// the deployer's Lasna nonce first. Don't send other Lasna transactions from the deployer while this runs.
///
///   forge script script/DeploySpike.s.sol --multi --broadcast
///
/// Env: PRIVATE_KEY (required), LEADER (default: deployer), REACTIVE_FUNDING in lREACT wei (default 2 ether),
/// RECEIVER_FUNDING in Base Sepolia wei (default 0.005 ether), BASE_SEPOLIA_RPC, LASNA_RPC.
contract DeploySpike is Script {
    address internal constant CALLBACK_PROXY = 0x476F44b11F5C942c58f4c8E3d0300E5710743585;
    uint256 internal constant BASE_SEPOLIA = 84_532;
    uint256 internal constant NVDA_PRICE = 181.4e6; // USDG (6 decimals) per NVDA
    uint256 internal constant COPY_USDG = 10e6; // USDG spent per copied buy

    struct Spike {
        address deployer;
        address leader;
        address predicted;
        MockERC20 usdg;
        MockERC20 nvda;
        MockVenue venue;
        SpikeReceiver receiver;
        AlonqReactive reactive;
    }

    function run() external {
        uint256 pk = vm.envUint("PRIVATE_KEY");
        Spike memory d;
        d.deployer = vm.addr(pk);
        d.leader = vm.envOr("LEADER", d.deployer);

        uint256 dest = vm.createFork("base_sepolia");
        uint256 rnk = vm.createFork("lasna");

        vm.selectFork(rnk);
        require(block.chainid == 5_318_007, "lasna RPC is not chain 5318007");
        d.predicted = vm.computeCreateAddress(d.deployer, vm.getNonce(d.deployer));

        vm.selectFork(dest);
        require(block.chainid == BASE_SEPOLIA, "base_sepolia RPC is not chain 84532");
        _deployDestination(pk, d);

        vm.selectFork(rnk);
        _deployReactive(pk, d);

        // Back on Base Sepolia: announce one follower so the reactive contract starts calling back.
        vm.selectFork(dest);
        vm.startBroadcast(pk);
        d.receiver.announce(d.leader);
        vm.stopBroadcast();

        _record(d);
    }

    /// @dev Base Sepolia: mocks, venue, receiver (authenticating callbacks from the predicted address).
    function _deployDestination(uint256 pk, Spike memory d) internal {
        uint256 funding = vm.envOr("RECEIVER_FUNDING", uint256(0.005 ether));
        vm.startBroadcast(pk);
        d.usdg = new MockERC20("USD Global (ALONQ dev mock)", "USDG", 6);
        d.nvda = new MockERC20("NVIDIA Stock Token (ALONQ dev mock)", "NVDA", 18);
        d.venue = new MockVenue(d.usdg);
        d.venue.setPrice(address(d.nvda), NVDA_PRICE);
        d.nvda.mint(address(d.venue), 1_000_000e18);
        d.usdg.mint(address(d.venue), 100_000_000e6);
        d.receiver = new SpikeReceiver{ value: funding }(
            IPayable(payable(CALLBACK_PROXY)), d.predicted, d.venue, COPY_USDG
        );
        d.usdg.mint(address(d.receiver), 1_000e6);
        d.usdg.mint(d.leader, 100_000e6);
        vm.stopBroadcast();
    }

    /// @dev Reactive Lasna: AlonqReactive at the predicted address, watching the leader.
    function _deployReactive(uint256 pk, Spike memory d) internal {
        uint256 funding = vm.envOr("REACTIVE_FUNDING", uint256(2 ether));
        address[] memory tokens = new address[](1);
        tokens[0] = address(d.nvda);
        address[] memory venues = new address[](1);
        venues[0] = address(d.venue);
        vm.startBroadcast(pk);
        d.reactive = new AlonqReactive{ value: funding }(
            BASE_SEPOLIA, address(d.receiver), address(0), tokens, venues, address(0), 0
        );
        require(
            address(d.reactive) == d.predicted,
            "reactive address != prediction (deployer nonce moved on Lasna)"
        );
        d.reactive.addLeader(d.leader);
        vm.stopBroadcast();
    }

    function _record(Spike memory d) internal {
        string memory key = "spike";
        vm.serializeAddress(key, "deployer", d.deployer);
        vm.serializeAddress(key, "leader", d.leader);
        vm.serializeAddress(key, "usdg", address(d.usdg));
        vm.serializeAddress(key, "nvda", address(d.nvda));
        vm.serializeAddress(key, "venue", address(d.venue));
        vm.serializeAddress(key, "receiver", address(d.receiver));
        string memory json = vm.serializeAddress(key, "reactive", address(d.reactive));
        vm.writeJson(json, "./deployments/spike-lasna-base-sepolia.json");

        console.log("Base Sepolia  USDG     ", address(d.usdg));
        console.log("Base Sepolia  NVDA     ", address(d.nvda));
        console.log("Base Sepolia  venue    ", address(d.venue));
        console.log("Base Sepolia  receiver ", address(d.receiver));
        console.log("Lasna         reactive ", address(d.reactive));
        console.log("Leader                 ", d.leader);
    }
}
