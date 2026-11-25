// SPDX-License-Identifier: MIT
pragma solidity ^0.8.29;

import { GuardMode } from "./AlonqTypes.sol";

/// @notice The copy maths, pure, so the vault, the tests and the app (apps/web/src/lib/copy/engine.ts)
/// all use the same rules.
/// Prices are USDG units (6 decimals) per one whole token. Stock Token balances are raw: the Chainlink
/// feed price already includes the token's uiMultiplier, so value = raw amount × feed price, and the
/// multiplier is never applied again.
library PriceGuard {
    uint256 internal constant BPS = 10_000;

    /// @notice New York is UTC-5 in winter (EST). Fixed: in summer (EDT) the window below starts and ends an
    /// hour early, which only matters in the hour before Sunday's open and after Friday's close.
    uint256 internal constant NY_OFFSET = 5 hours;
    uint256 internal constant SESSION_HOUR = 20; // 24/5 sessions run Sunday 20:00 to Friday 20:00 ET

    /// @notice Whether the 24/5 stock session is closed for the weekend: Friday 20:00 to Sunday 20:00, New York.
    /// Contracts can't read market sessions, but the weekend is plain calendar arithmetic.
    function weekendClosed(uint256 timestamp) internal pure returns (bool) {
        uint256 t = timestamp - NY_OFFSET;
        uint256 day = (t / 1 days + 4) % 7; // 0 = Sunday (1 Jan 1970 was a Thursday)
        uint256 hour = (t % 1 days) / 1 hours;
        return (day == 5 && hour >= SESSION_HOUR) || day == 6 || (day == 0 && hour < SESSION_HOUR);
    }

    /// @notice LIVE while the session is open and the feed is younger than `liveStaleness`. HELD on the weekend,
    /// or when the feed is older than that (a quiet stretch, a holiday) but within `maxHeldAge`. Older than
    /// `maxHeldAge`, the price is stale (`ok` false).
    /// @dev Feeds update on price deviation plus a slow heartbeat, so age alone can't tell a quiet weekday
    /// night from a weekend: the calendar does, and age covers holidays.
    function mode(uint256 age, uint256 liveStaleness, uint256 maxHeldAge, bool closed)
        internal
        pure
        returns (bool ok, GuardMode m)
    {
        if (age > maxHeldAge) return (false, GuardMode.Held);
        if (closed || age > liveStaleness) return (true, GuardMode.Held);
        return (true, GuardMode.Live);
    }

    /// @notice USD value of `amount` raw token units at `price`.
    function value(uint256 amount, uint256 price, uint8 decimals) internal pure returns (uint256) {
        return amount * price / 10 ** decimals;
    }

    /// @notice Fewest tokens a buy of `usdIn` may return: usdIn / (price × (1 + guard)).
    function minTokensOut(uint256 usdIn, uint256 price, uint8 decimals, uint256 guardBps)
        internal
        pure
        returns (uint256)
    {
        return usdIn * 10 ** decimals * BPS / (price * (BPS + guardBps));
    }

    /// @notice Least USDG a sale of `tokensIn` may return: tokensIn × price × (1 − guard).
    function minUsdOut(uint256 tokensIn, uint256 price, uint8 decimals, uint256 guardBps)
        internal
        pure
        returns (uint256)
    {
        return value(tokensIn, price, decimals) * (BPS - guardBps) / BPS;
    }

    /// @notice How far a fill was from the reference price, in bps, against the follower (0 if better).
    /// Buy: fewer tokens than the reference amount; sell: less USDG than the reference value.
    function deviationBps(uint256 refOut, uint256 got) internal pure returns (uint256) {
        if (refOut == 0 || got >= refOut) return 0;
        return (refOut - got) * BPS / refOut;
    }
}
