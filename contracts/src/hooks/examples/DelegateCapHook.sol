// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {BaseOrderHook} from "./BaseOrderHook.sol";
import {IGatewayAccount} from "../IOrderHook.sol";

/// @title DelegateCapHook
/// @notice Capped delegate key: a third party (an operator of the account) may add risk only within limits the owner
///         set: an expiry, a market list, a per-order notional cap and a cumulative notional budget.
/// @dev The owner is never limited by this hook. A delegate's reduce-only orders and cancels skip hooks at the
///      gateway, so a delegate can always close what it opened. Budget is spent on the order's worst-case notional.
contract DelegateCapHook is BaseOrderHook {
    struct Cap {
        uint32 expiry; // unix seconds; 0 = revoked
        uint64 marketMask; // bit m allows market m (m < 64); 0 = any market
        uint96 maxOrderNotional; // USD, 18 decimals; 0 = no per-order cap
        uint96 budget; // cumulative USD, 18 decimals
        uint96 spent;
    }

    mapping(address account => mapping(address delegate => Cap)) public caps;

    event CapSet(address indexed account, address indexed delegate, uint32 expiry, uint64 marketMask, uint96 maxOrder, uint96 budget);
    event BudgetSpent(address indexed account, address indexed delegate, uint256 notional, uint256 spent);

    error DelegateNotAllowed(address delegate);
    error DelegateExpired(address delegate, uint32 expiry);
    error MarketNotAllowed(uint16 marketId);
    error OrderTooLarge(uint256 notional, uint256 cap);
    error BudgetExceeded(uint256 wouldSpend, uint256 budget);

    constructor(address gateway_, address perpsManager_) BaseOrderHook(gateway_, perpsManager_) {}

    /// @notice Sets or replaces a delegate's cap and resets what it has spent. `expiry` 0 revokes.
    function setCap(address account, address delegate, uint32 expiry, uint64 marketMask, uint96 maxOrder, uint96 budget)
        external
        onlyAccountOwner(account)
    {
        caps[account][delegate] = Cap(expiry, marketMask, maxOrder, budget, 0);
        emit CapSet(account, delegate, expiry, marketMask, maxOrder, budget);
    }

    function beforeOrder(OrderContext calldata ctx, bytes calldata) external override onlyGateway {
        if (ctx.caller == IGatewayAccount(ctx.account).owner()) return;
        Cap storage c = caps[ctx.account][ctx.caller];
        if (c.expiry == 0) revert DelegateNotAllowed(ctx.caller);
        if (block.timestamp > c.expiry) revert DelegateExpired(ctx.caller, c.expiry);
        if (c.marketMask != 0 && (ctx.marketId >= 64 || (c.marketMask >> ctx.marketId) & 1 == 0)) {
            revert MarketNotAllowed(ctx.marketId);
        }
        uint256 n = orderNotional(ctx);
        if (c.maxOrderNotional != 0 && n > c.maxOrderNotional) revert OrderTooLarge(n, c.maxOrderNotional);
        uint256 spent = uint256(c.spent) + n;
        if (spent > c.budget) revert BudgetExceeded(spent, c.budget);
        c.spent = uint96(spent);
        emit BudgetSpent(ctx.account, ctx.caller, n, spent);
    }
}
