// SPDX-License-Identifier: MIT
pragma solidity ^0.8.29;

import { Test } from "forge-std/Test.sol";
import { IERC20 } from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import { IERC20Metadata } from "@openzeppelin/contracts/token/ERC20/extensions/IERC20Metadata.sol";
import { UniswapV4Adapter } from "../../src/UniswapV4Adapter.sol";
import { IPoolManagerV4 } from "../../src/interfaces/IPoolManagerV4.sol";
import { IAggregatorV3 } from "../../src/interfaces/IAggregatorV3.sol";
import { TokenRegistry } from "../../src/TokenRegistry.sol";
import { PriceGuard } from "../../src/libraries/PriceGuard.sol";

/// @notice Checks the routes `pnpm find-routes` picked (config/routes/<SYMBOL>.json, from Uniswap's V4Quoter) with
/// real swaps through the real adapter on a Robinhood Chain fork: for every token the deploy would list, a $25
/// buy and the sell back, each with the vault's minOut at the 1% weekday guard from the Chainlink price.
/// Gated, because it makes real swaps against the RPC (a fresh fork per token: the public RPC prunes old state):
///   CHECK_ROUTES=1 forge test --match-contract CheckRoutes -vv
contract CheckRoutesForkTest is Test {
    IPoolManagerV4 constant POOL_MANAGER = IPoolManagerV4(0x8366a39CC670B4001A1121B8F6A443A643e40951);
    address constant USDG = 0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168;
    uint256 constant USD_IN = 25e6;
    uint256 constant GUARD_BPS = 100;
    int256 constant LIST_MAX_BPS = 100;

    struct FeedEntry {
        address feed;
        uint256 liveStaleness;
        string symbol;
        address token;
    }

    string rpc;

    function setUp() public {
        rpc = vm.envOr("ROBINHOOD_RPC", string(""));
        if (!vm.envOr("CHECK_ROUTES", false) || bytes(rpc).length == 0) vm.skip(true);
    }

    function test_listedRoutesSwapWithinTheGuard() public {
        FeedEntry[] memory feeds =
            abi.decode(vm.parseJson(vm.readFile("./config/robinhood-feeds.json"), ".feeds"), (FeedEntry[]));
        uint256 checked;
        for (uint256 i; i < feeds.length; i++) {
            string memory path = string.concat("./config/routes/", feeds[i].symbol, ".json");
            if (!vm.exists(path)) continue;
            string memory r = vm.readFile(path);
            if (!vm.keyExistsJson(r, ".buyBps")) continue;
            int256 b = vm.parseJsonInt(r, ".buyBps");
            int256 s = vm.parseJsonInt(r, ".sellBps");
            if (b > LIST_MAX_BPS || b < -LIST_MAX_BPS || s > LIST_MAX_BPS || s < -LIST_MAX_BPS) continue;
            _swap(feeds[i], vm.parseJsonBytes(r, ".buyRoute"), vm.parseJsonBytes(r, ".sellRoute"));
            checked++;
        }
        emit log_named_uint("tokens checked", checked);
        assertGt(checked, 0);
    }

    /// @dev A $25 buy and the sell back, with the vault's minOut at a 1% guard. Reverts (fails) if either misses.
    function _swap(FeedEntry memory f, bytes memory buyRoute, bytes memory sellRoute) internal {
        vm.createSelectFork(rpc);
        TokenRegistry.Seed[] memory seeds = new TokenRegistry.Seed[](1);
        seeds[0] = TokenRegistry.Seed(f.token, IAggregatorV3(f.feed), 1 days);
        TokenRegistry registry = new TokenRegistry(address(this), IERC20Metadata(USDG), seeds);
        UniswapV4Adapter adapter = new UniswapV4Adapter(address(this), POOL_MANAGER, IERC20(USDG));
        adapter.setRoute(f.token, buyRoute, sellRoute);
        uint256 price = registry.quote(f.token).price;

        deal(USDG, address(this), USD_IN);
        IERC20(USDG).approve(address(adapter), USD_IN);
        uint256 got = adapter.buy(f.token, USD_IN, PriceGuard.minTokensOut(USD_IN, price, 18, GUARD_BPS));
        IERC20(f.token).approve(address(adapter), got);
        uint256 back = adapter.sell(f.token, got, PriceGuard.minUsdOut(got, price, 18, GUARD_BPS));
        emit log_string(string.concat(
                f.symbol,
                ": $25.00 bought ",
                vm.toString(got),
                " wei, sold back for ",
                vm.toString(back),
                " USDG units"
            ));
    }
}
