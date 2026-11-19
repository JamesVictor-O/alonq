// SPDX-License-Identifier: MIT
pragma solidity ^0.8.29;

import { Ownable } from "@openzeppelin/contracts/access/Ownable.sol";
import { IERC20Metadata } from "@openzeppelin/contracts/token/ERC20/extensions/IERC20Metadata.sol";
import { IAggregatorV3 } from "./interfaces/IAggregatorV3.sol";
import { IStockToken } from "./interfaces/IStockToken.sol";

/// @title TokenRegistry
/// @notice The official Robinhood Stock Tokens ALONQ will copy, each with its Chainlink feed and swap
/// route. Seed only from docs.robinhood.com/chain/contracts (or api.robinhood.com/rhj/assets).
/// Adding or changing a token waits out a 48-hour timelock; turning one off is instant.
contract TokenRegistry is Ownable {
    struct Token {
        IAggregatorV3 feed;
        uint32 staleAfter; // seconds before the price counts as stale ("market closed")
        uint8 feedDecimals;
        uint8 tokenDecimals;
        bool active;
        bytes buyRoute; // USDG → token, interpreted by the swap adapter
        bytes sellRoute; // token → USDG
    }

    /// @notice A token listed at deployment: active from the first block, without the timelock.
    struct Seed {
        address token;
        IAggregatorV3 feed;
        uint32 staleAfter;
        bytes buyRoute;
        bytes sellRoute;
    }

    /// @notice Everything a vault needs to price and trade a token, in one read.
    struct Quote {
        uint256 price; // USDG units per 1 whole token; 0 if the feed has no valid answer
        bool fresh; // updated within staleAfter and the issuer hasn't paused the oracle
        bool active; // on the official list
        uint8 decimals; // token decimals
    }

    uint256 public constant TIMELOCK = 48 hours;

    IERC20Metadata public immutable usdg;
    uint8 public immutable usdgDecimals;

    mapping(address token => Token) internal tokens;
    mapping(address token => uint256 readyAt) public pending;
    address[] internal proposed;

    event TokenProposed(address indexed token, address feed, uint32 staleAfter, uint256 readyAt);
    event TokenActivated(address indexed token);
    event TokenDeactivated(address indexed token);

    error NotReady();
    error InvalidToken();

    /// @param seeds The initial official list, visible on-chain from deployment. Later additions and
    /// changes wait out the timelock.
    constructor(address owner_, IERC20Metadata usdg_, Seed[] memory seeds) Ownable(owner_) {
        usdg = usdg_;
        usdgDecimals = usdg_.decimals();
        for (uint256 i; i < seeds.length; i++) {
            Seed memory s = seeds[i];
            _set(s.token, s.feed, s.staleAfter, s.buyRoute, s.sellRoute, true);
            emit TokenActivated(s.token);
        }
    }

    /// @notice Propose a token (or a change to one). It stays inactive until `activate` after the timelock.
    function propose(
        address token,
        IAggregatorV3 feed,
        uint32 staleAfter,
        bytes calldata buyRoute,
        bytes calldata sellRoute
    ) external onlyOwner {
        _set(token, feed, staleAfter, buyRoute, sellRoute, false);
        pending[token] = block.timestamp + TIMELOCK;
        emit TokenProposed(token, address(feed), staleAfter, pending[token]);
    }

    function _set(
        address token,
        IAggregatorV3 feed,
        uint32 staleAfter,
        bytes memory buyRoute,
        bytes memory sellRoute,
        bool active
    ) internal {
        if (token == address(0) || address(feed) == address(0) || staleAfter == 0) {
            revert InvalidToken();
        }
        if (tokens[token].feed == IAggregatorV3(address(0))) proposed.push(token);
        tokens[token] = Token({
            feed: feed,
            staleAfter: staleAfter,
            feedDecimals: feed.decimals(),
            tokenDecimals: IERC20Metadata(token).decimals(),
            active: active,
            buyRoute: buyRoute,
            sellRoute: sellRoute
        });
    }

    function activate(address token) external onlyOwner {
        uint256 readyAt = pending[token];
        if (readyAt == 0 || block.timestamp < readyAt) revert NotReady();
        tokens[token].active = true;
        delete pending[token];
        emit TokenActivated(token);
    }

    /// @notice Turning a token off is instant: safety beats delay.
    function deactivate(address token) external onlyOwner {
        tokens[token].active = false;
        emit TokenDeactivated(token);
    }

    function isActive(address token) external view returns (bool) {
        return tokens[token].active;
    }

    /// @notice Price, freshness and listing for `token`. Never reverts.
    /// @dev A feed that reverts, answers <= 0 or reports a future timestamp gives price 0 / not fresh.
    function quote(address token) external view returns (Quote memory q) {
        Token storage t = tokens[token];
        q.active = t.active;
        q.decimals = t.tokenDecimals;
        if (address(t.feed) == address(0)) return q;

        try t.feed.latestRoundData() returns (uint80, int256 answer, uint256, uint256 updatedAt, uint80) {
            if (answer > 0 && updatedAt <= block.timestamp) {
                // casting to 'uint256' is safe because answer > 0 here
                // forge-lint: disable-next-line(unsafe-typecast)
                q.price = _scale(uint256(answer), t.feedDecimals, usdgDecimals);
                q.fresh = block.timestamp - updatedAt <= t.staleAfter;
            }
        } catch { }

        if (q.fresh) {
            // Corporate actions: the issuer pauses the oracle. Tokens without the method (mocks) are unaffected.
            try IStockToken(token).oraclePaused() returns (bool paused) {
                if (paused) q.fresh = false;
            } catch { }
        }
    }

    function routes(address token) external view returns (bytes memory buyRoute, bytes memory sellRoute) {
        Token storage t = tokens[token];
        return (t.buyRoute, t.sellRoute);
    }

    function tokenInfo(address token_)
        external
        view
        returns (address feed, uint32 staleAfter, uint8 tokenDecimals, bool active)
    {
        Token storage t = tokens[token_];
        return (address(t.feed), t.staleAfter, t.tokenDecimals, t.active);
    }

    /// @notice Every token ever proposed (active or not), for the app and the indexer.
    function allTokens() external view returns (address[] memory) {
        return proposed;
    }

    function _scale(uint256 amount, uint8 from, uint8 to) internal pure returns (uint256) {
        if (from == to) return amount;
        return from > to ? amount / 10 ** (from - to) : amount * 10 ** (to - from);
    }
}
