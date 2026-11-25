// SPDX-License-Identifier: MIT
pragma solidity ^0.8.29;

import { Test } from "forge-std/Test.sol";
import { IERC20Metadata } from "@openzeppelin/contracts/token/ERC20/extensions/IERC20Metadata.sol";
import { Ownable } from "@openzeppelin/contracts/access/Ownable.sol";
import { TokenRegistry } from "../src/TokenRegistry.sol";
import { MockERC20 } from "../src/dev/MockERC20.sol";
import { MockStockToken } from "../src/dev/MockStockToken.sol";
import { MockFeed } from "../src/dev/MockFeed.sol";

contract TokenRegistryTest is Test {
    TokenRegistry reg;
    MockERC20 usdg;
    MockStockToken nvda;
    MockFeed feed;

    function setUp() public {
        vm.warp(1_000_000);
        usdg = new MockERC20("USDG", "USDG", 6);
        nvda = new MockStockToken("NVDA", "NVDA");
        feed = new MockFeed(8, 181.4e8);
        reg = new TokenRegistry(address(this), IERC20Metadata(address(usdg)), new TokenRegistry.Seed[](0));
    }

    function _listNvda() internal {
        reg.propose(address(nvda), feed, 0);
        vm.warp(block.timestamp + 48 hours);
        feed.set(181.4e8);
        reg.activate(address(nvda));
    }

    function test_activationWaitsOutTheTimelock() public {
        reg.propose(address(nvda), feed, 0);
        vm.expectRevert(TokenRegistry.NotReady.selector);
        reg.activate(address(nvda));
        vm.warp(block.timestamp + 48 hours - 1);
        vm.expectRevert(TokenRegistry.NotReady.selector);
        reg.activate(address(nvda));
        vm.warp(block.timestamp + 1);
        reg.activate(address(nvda));
        assertTrue(reg.isActive(address(nvda)));
    }

    function test_seededTokensAreActiveFromDeployment() public {
        TokenRegistry.Seed[] memory seeds = new TokenRegistry.Seed[](1);
        seeds[0] = TokenRegistry.Seed(address(nvda), feed, 30 minutes);
        TokenRegistry seeded = new TokenRegistry(address(this), IERC20Metadata(address(usdg)), seeds);
        assertTrue(seeded.isActive(address(nvda)));
        assertEq(seeded.quote(address(nvda)).price, 181.4e6);
        assertEq(seeded.pending(address(nvda)), 0, "no timelock for the initial list");
        assertEq(seeded.allTokens().length, 1);
    }

    function test_unproposedTokenCannotBeActivated() public {
        vm.expectRevert(TokenRegistry.NotReady.selector);
        reg.activate(address(nvda));
    }

    function test_deactivationIsInstant() public {
        _listNvda();
        reg.deactivate(address(nvda));
        assertFalse(reg.isActive(address(nvda)));
        assertFalse(reg.quote(address(nvda)).active);
    }

    function test_priceIsScaledFromFeedDecimalsToUsdgDecimals() public {
        _listNvda();
        TokenRegistry.Quote memory q = reg.quote(address(nvda));
        assertEq(q.price, 181.4e6, "8-decimal feed -> 6-decimal USDG");
        assertEq(q.updatedAt, block.timestamp);
        assertEq(q.liveStaleness, 1 hours, "the default");
        assertTrue(q.active);
        assertEq(q.decimals, 18);
    }

    function test_anOldPriceIsStillReported_theVaultDecidesLiveHeldOrStale() public {
        _listNvda();
        vm.warp(block.timestamp + 3 days);
        TokenRegistry.Quote memory q = reg.quote(address(nvda));
        assertEq(q.price, 181.4e6);
        assertEq(q.updatedAt, block.timestamp - 3 days);
    }

    function test_feedDecimalsAreReadNotAssumed() public {
        MockFeed eighteen = new MockFeed(18, 181.4e18);
        TokenRegistry.Seed[] memory seeds = new TokenRegistry.Seed[](1);
        seeds[0] = TokenRegistry.Seed(address(nvda), eighteen, 0);
        TokenRegistry r = new TokenRegistry(address(this), IERC20Metadata(address(usdg)), seeds);
        assertEq(r.quote(address(nvda)).price, 181.4e6);
    }

    function test_pausedOracleIsReported() public {
        _listNvda();
        nvda.setOraclePaused(true);
        assertTrue(reg.quote(address(nvda)).oraclePaused);
    }

    function test_liveStalenessIsCapped() public {
        vm.expectRevert(TokenRegistry.InvalidToken.selector);
        reg.propose(address(nvda), feed, 2 days);
    }

    function test_badAnswersGiveNoPrice() public {
        _listNvda();
        feed.set(0);
        assertEq(reg.quote(address(nvda)).price, 0);
        feed.set(-1);
        assertEq(reg.quote(address(nvda)).price, 0);
        feed.setAt(181e8, block.timestamp + 1); // from the future
        assertEq(reg.quote(address(nvda)).price, 0);
    }

    function test_unknownTokenQuotesEmpty() public view {
        TokenRegistry.Quote memory q = reg.quote(address(0xBEEF));
        assertEq(q.price, 0);
        assertFalse(q.active);
    }

    function test_onlyOwnerChangesTheList() public {
        address stranger = makeAddr("stranger");
        vm.startPrank(stranger);
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, stranger));
        reg.propose(address(nvda), feed, 0);
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, stranger));
        reg.deactivate(address(nvda));
        vm.stopPrank();
    }
}
