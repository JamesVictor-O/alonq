// SPDX-License-Identifier: MIT
pragma solidity ^0.8.29;

import { Test } from "forge-std/Test.sol";
import { PriceGuard } from "../src/libraries/PriceGuard.sol";
import { GuardMode } from "../src/libraries/AlonqTypes.sol";

/// @notice The calendar and age rules that pick LIVE, HELD or stale. Mirrored in apps/web/src/lib/copy/engine.ts
/// (same timestamps in engine.test.ts).
contract PriceGuardTest is Test {
    // New York (EST) wall-clock times in late November 2026.
    uint256 constant WED_NOON = 1_795_021_200;
    uint256 constant FRI_1959 = 1_795_222_740;
    uint256 constant FRI_2000 = 1_795_222_800;
    uint256 constant SAT_NOON = 1_795_280_400;
    uint256 constant SUN_1959 = 1_795_395_540;
    uint256 constant SUN_2000 = 1_795_395_600;

    function test_weekendIsFriday2000ToSunday2000NewYork() public pure {
        assertFalse(PriceGuard.weekendClosed(WED_NOON));
        assertFalse(PriceGuard.weekendClosed(FRI_1959));
        assertTrue(PriceGuard.weekendClosed(FRI_2000));
        assertTrue(PriceGuard.weekendClosed(SAT_NOON));
        assertTrue(PriceGuard.weekendClosed(SUN_1959));
        assertFalse(PriceGuard.weekendClosed(SUN_2000));
    }

    function test_heldOnTheWeekendEvenWithAFreshPrice() public pure {
        (bool ok, GuardMode m) = PriceGuard.mode(60, 1 hours, 72 hours, true);
        assertTrue(ok);
        assertEq(uint8(m), uint8(GuardMode.Held));
    }

    function test_liveOnAWeekdayInsideTheLiveWindow_heldBeyondIt() public pure {
        (bool ok, GuardMode m) = PriceGuard.mode(5 hours, 8 hours, 72 hours, false);
        assertTrue(ok);
        assertEq(uint8(m), uint8(GuardMode.Live), "a quiet afternoon on a slow feed is still live");
        (, m) = PriceGuard.mode(9 hours, 8 hours, 72 hours, false);
        assertEq(uint8(m), uint8(GuardMode.Held), "older than the window (e.g. a holiday)");
    }

    function test_staleBeyondMaxHeldAgeWhateverTheDay() public pure {
        (bool ok,) = PriceGuard.mode(73 hours, 1 days, 72 hours, true);
        assertFalse(ok);
        (ok,) = PriceGuard.mode(73 hours, 1 days, 72 hours, false);
        assertFalse(ok);
    }
}
