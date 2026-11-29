// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @title IOrderHook
/// @notice A rule an account attaches to its orders at the HookGateway.
/// @dev The gateway calls every hook the account registered, in registration order, for each order that can add risk:
///      `beforeOrder` → RISEx router → `afterOrder`, all in one transaction. Either call may revert, which reverts the
///      whole order including the fill. Reduce-only orders and cancels never call hooks, so no hook can stop a close.
///      `afterOrder` sees the taker fill only: a resting order that fills later does not call hooks again, so a hook
///      that bounds risk should bound the order's worst case in `beforeOrder`.
///      Hooks may write state. A hook must check `msg.sender` is the gateway it trusts before writing.
interface IOrderHook {
    struct OrderContext {
        address account; // the RISEx account that trades
        address caller; // who asked the gateway (the account's owner or an operator)
        uint88 data; // RISEx router order word
        uint16 marketId;
        uint32 sizeSteps;
        uint24 priceTicks; // limit price in ticks; the order's worst price
        bool sell;
        bool reduceOnly; // always false when hooks are called
    }

    function beforeOrder(OrderContext calldata ctx, bytes calldata hookData) external;

    /// @param sizeBefore Position size in the order's market before the router call (RISEx base units, signed)
    /// @param sizeAfter Position size after it, in the same transaction
    function afterOrder(OrderContext calldata ctx, uint56 orderId, int256 sizeBefore, int256 sizeAfter, bytes calldata hookData)
        external;
}

/// @notice What the gateway needs from an account
interface IGatewayAccount {
    function owner() external view returns (address);

    /// @notice Whether `who` may submit orders for this account through the gateway
    function isTrader(address who) external view returns (bool);
}
