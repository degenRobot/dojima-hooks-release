// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {BaseOrderHook} from "./BaseOrderHook.sol";

/// @title RiskCapHook
/// @notice Caps one order's worst-case notional before it is sent, and the traded market's leverage after it fills
/// @dev Leverage = |position| × mark / RISEx account equity, for the market just traded. The after-check is the part
///      only a relaying gateway can enforce: it reads the real fill and reverts the whole order if it overshoots.
contract RiskCapHook is BaseOrderHook {
    struct Cap {
        uint128 maxOrderNotional; // USD, 18 decimals; 0 = no cap
        uint32 maxLeverageBps; // 10_000 = 1x; 0 = no cap
    }

    mapping(address account => Cap) public caps;

    event CapSet(address indexed account, uint128 maxOrderNotional, uint32 maxLeverageBps);

    error OrderTooLarge(uint256 notional, uint256 cap);
    error LeverageTooHigh(uint256 leverageBps, uint256 cap);

    constructor(address gateway_, address perpsManager_) BaseOrderHook(gateway_, perpsManager_) {}

    function setCap(address account, uint128 maxOrderNotional, uint32 maxLeverageBps)
        external
        onlyAccountOwner(account)
    {
        caps[account] = Cap(maxOrderNotional, maxLeverageBps);
        emit CapSet(account, maxOrderNotional, maxLeverageBps);
    }

    function beforeOrder(OrderContext calldata ctx, bytes calldata) external view override onlyGateway {
        uint256 cap = caps[ctx.account].maxOrderNotional;
        if (cap == 0) return;
        uint256 n = orderNotional(ctx);
        if (n > cap) revert OrderTooLarge(n, cap);
    }

    function afterOrder(OrderContext calldata ctx, uint56, int256, int256 sizeAfter, bytes calldata)
        external
        view
        override
        onlyGateway
    {
        uint256 cap = caps[ctx.account].maxLeverageBps;
        if (cap == 0 || sizeAfter == 0) return;
        int256 eq = equity(ctx.account);
        uint256 lev = eq <= 0 ? type(uint256).max : positionNotional(ctx.marketId, sizeAfter) * 10_000 / uint256(eq);
        if (lev > cap) revert LeverageTooHigh(lev, cap);
    }
}
