// SPDX-License-Identifier: MIT
pragma solidity ^0.8.29;

import { ISystemContract } from "reactive-lib/interfaces/ISystemContract.sol";
import { AlonqVault } from "../src/AlonqVault.sol";
import { LeaderTrade } from "../src/libraries/AlonqTypes.sol";
import { Fixture } from "./utils/Fixture.sol";
import { Relay } from "./utils/MockSystem.sol";

/// @notice Measures what the gas constants are set from. Run with -vv to see the numbers:
///   forge test --match-contract GasTest -vv
/// Vault gas here uses MockAdapter; a real Uniswap v4 route costs more (see the fork test's measurement),
/// which is why VAULT_GAS carries a wide margin over these figures.
contract GasTest is Fixture {
    function _callbackGas(uint256 vaults) internal returns (uint256 used) {
        _vaults(vaults);
        _leaderBuys(address(nvda), 1e18);
        ISystemContract.CallbackConfiguration_V_1_0 memory c = sys.callbackAt(delivered);
        bytes memory payload = Relay.inject(c.payload, address(rc));
        vm.prank(PROXY);
        (bool ok,) = address(executor).call{ gas: c.gasLimit }(payload);
        used = _lastGas();
        assertTrue(ok);
        assertLt(used, c.gasLimit, "within the requested callback gas");
    }

    /// @dev Gas used by the last call, read raw from vm.lastCallGas() (word 1 of its struct).
    function _lastGas() internal view returns (uint256 used) {
        (bool ok, bytes memory ret) = address(vm).staticcall(abi.encodeWithSignature("lastCallGas()"));
        require(ok && ret.length >= 64, "lastCallGas");
        assembly {
            used := mload(add(ret, 64))
        }
    }

    function test_gasOneVaultBuy() public {
        uint256 one = _callbackGas(1);
        emit log_named_uint("callback, 1 vault buying", one);
        assertLt(one, rc.callbackGas(1));
    }

    function test_gasFullBatchOfTenBuys() public {
        uint256 ten = _callbackGas(10);
        emit log_named_uint("callback, 10 vaults buying", ten);
        emit log_named_uint("requested gas for 10", rc.callbackGas(10));
        assertLt(ten, rc.callbackGas(10));
    }

    function test_gasPerVaultCopy() public {
        AlonqVault v = _vaults(1)[0];
        LeaderTrade memory t = _trade(address(nvda), true, 1e18, 1);
        vm.prank(address(executor));
        v.copy(t, 200e6);
        uint256 used = _lastGas();
        emit log_named_uint("one vault copy (first buy of a token)", used);
        assertLt(used * 3 / 2, executor.VAULT_GAS(), "VAULT_GAS keeps a 1.5x margin over the mock copy");
        // Real Uniswap v4 buys measured ~291k per vault on a Robinhood fork (test/fork).
        assertLt(uint256(291_000) * 3 / 2, executor.VAULT_GAS() + 1, "and ~1.5x over the real v4 copy");
        assertEq(executor.VAULT_GAS(), rc.VAULT_GAS(), "executor and reactive agree");
    }

    function test_gasReactWithFullFanOut() public {
        _vaults(25); // seven callbacks from one react()
        _newTx();
        _react(_swapLog(address(nvda), 1e18)); // the trade's swap: the leader's transfer that follows is the buy
        // Measure react() itself: a system contract that accepts callbacks without storing them.
        vm.etch(SYSTEM, type(LightSystem).runtimeCode);
        vm.prank(SYSTEM);
        rc.react(_transferLog(address(nvda), poolManager, leader, 1e18));
        uint256 used = _lastGas();
        assertEq(rc.tradeId(), 1, "it was a trade");
        emit log_named_uint("react(), the leader's buy, 7 callbacks (system contract cost excluded)", used);
        assertLt(used, 900_000, "under Reactive's react() gas cap");
    }
}

/// @dev Accepts what react() asks for without recording it, so only react()'s own gas is measured.
contract LightSystem {
    function subscribe(uint256, address, uint256, uint256, uint256, uint256) external { }
    // forge-lint: disable-next-line(mixed-case-function)
    function requestCallbackV_1_0(ISystemContract.CallbackConfiguration_V_1_0 memory) external { }
}
