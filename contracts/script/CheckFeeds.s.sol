// SPDX-License-Identifier: MIT
pragma solidity ^0.8.29;

import { Script, console } from "forge-std/Script.sol";
import { IERC20Metadata } from "@openzeppelin/contracts/token/ERC20/extensions/IERC20Metadata.sol";

interface IFeed {
    function description() external view returns (string memory);
    function decimals() external view returns (uint8);
    function latestRoundData() external view returns (uint80, int256, uint256, uint256, uint80);
    function getRoundData(uint80) external view returns (uint80, int256, uint256, uint256, uint80);
}

/// @notice Checks every feed in config/robinhood-feeds.json against Robinhood Chain before it's trusted:
/// the feed's description names the token's symbol, decimals, a positive and recent answer, and the longest
/// gap between updates on weekdays (New York time), from its recent rounds. That gap sets the token's
/// `liveStaleness` (the window in which a price counts as LIVE rather than HELD).
///
///   forge script script/CheckFeeds.s.sol --rpc-url $ROBINHOOD_RPC
///
/// Env: ROUNDS (default 120): how many past rounds to walk per feed.
contract CheckFeeds is Script {
    struct Entry {
        address feed;
        uint32 liveStaleness;
        string symbol;
        address token;
    }

    uint256 internal constant NY_OFFSET = 5 hours; // EST; an hour off in summer is fine for a weekday test

    function run() external view {
        string memory json = vm.readFile("./config/robinhood-feeds.json");
        Entry[] memory entries = abi.decode(vm.parseJson(json, ".feeds"), (Entry[]));
        uint256 rounds = vm.envOr("ROUNDS", uint256(120));
        console.log(
            "symbol | ok | decimals | price | age(s) | rounds | max weekday gap(s) | suggested liveStaleness(s)"
        );
        for (uint256 i; i < entries.length; i++) {
            _check(entries[i], rounds);
        }
    }

    function _check(Entry memory e, uint256 rounds) internal view {
        IFeed f = IFeed(e.feed);
        if (e.feed.code.length == 0) {
            console.log(string.concat(e.symbol, " | NO CONTRACT at the feed address"));
            return;
        }
        string memory desc = f.description();
        bool named = _contains(desc, e.symbol) && _contains(IERC20Metadata(e.token).symbol(), e.symbol);
        (uint80 id, int256 answer,, uint256 updatedAt,) = f.latestRoundData();
        (uint256 maxGap, uint256 seen) = _weekdayGap(f, id, updatedAt, rounds);
        uint256 suggested = maxGap * 3 / 2;
        if (suggested < 1 hours) suggested = 1 hours;
        if (suggested > 1 days) suggested = 1 days;
        console.log(
            string.concat(
                e.symbol,
                named && answer > 0 ? " | ok | " : " | CHECK: description/answer mismatch | ",
                vm.toString(f.decimals()),
                " | ",
                vm.toString(answer),
                " | ",
                vm.toString(block.timestamp - updatedAt),
                " | ",
                vm.toString(seen),
                " | ",
                vm.toString(maxGap),
                " | ",
                vm.toString(suggested)
            )
        );
        if (!named) console.log(string.concat("    description: ", desc));
    }

    /// @dev Longest gap between consecutive updates when both ends are on a weekday and the gap spans no weekend.
    function _weekdayGap(IFeed f, uint80 latest, uint256 latestAt, uint256 rounds)
        internal
        view
        returns (uint256 maxGap, uint256 seen)
    {
        uint256 later = latestAt;
        for (uint256 k = 1; k <= rounds && k < latest; k++) {
            try f.getRoundData(latest - uint80(k)) returns (uint80, int256, uint256, uint256 at, uint80) {
                if (at == 0 || at > later) break; // previous phase or no data
                if (_weekday(at) && _weekday(later) && later - at < 2 days) {
                    if (later - at > maxGap) maxGap = later - at;
                }
                later = at;
                seen++;
            } catch {
                break;
            }
        }
    }

    function _weekday(uint256 t) internal pure returns (bool) {
        uint256 day = ((t - NY_OFFSET) / 1 days + 4) % 7; // 0 = Sunday
        return day != 0 && day != 6;
    }

    function _contains(string memory hay, string memory needle) internal pure returns (bool) {
        bytes memory h = bytes(hay);
        bytes memory n = bytes(needle);
        if (n.length > h.length) return false;
        for (uint256 i; i + n.length <= h.length; i++) {
            bool hit = true;
            for (uint256 j; j < n.length; j++) {
                if (h[i + j] != n[j]) {
                    hit = false;
                    break;
                }
            }
            if (hit) return true;
        }
        return false;
    }
}
