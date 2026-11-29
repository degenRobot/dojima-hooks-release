// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {BaseOrderHook} from "./BaseOrderHook.sol";
import {IPerpsManager} from "../../core/interfaces/IPerpsManager.sol";

/// @title StopLossHook
/// @notice Per-market stop price, set for one side, and an account equity floor for a HookGateway account.
/// @dev A stop belongs to one side. A long stop refuses any order that would open, grow or flip into a long while
///      `mark <= stopPrice`. A short stop refuses any order that would open, grow or flip into a short while
///      `mark >= stopPrice`. Orders on the other side, and orders that only shrink a position, are never refused by
///      the stop, so a long stop never blocks a short and the reverse. The equity floor refuses every risk-adding order
///      while equity is below `minEquities[account]`.
///      `checkStop` is a view: it reports whether the stop has been crossed and acts on nothing. Someone who is
///      already the owner or an operator of the account must send the reduce-only close, which skips all hooks.
contract StopLossHook is BaseOrderHook {
    struct Stop {
        uint128 price; // USD, 18 decimals; 0 = off
        bool long; // true: protects a long position; false: protects a short
    }

    mapping(address account => mapping(uint16 marketId => Stop)) public stops;
    mapping(address account => uint128 minEquity) public minEquities;

    event StopPriceSet(address indexed account, uint16 indexed marketId, uint128 stopPrice, bool long);
    event EquityFloorSet(address indexed account, uint128 minEquity);

    error StopLossTriggered(uint16 marketId, uint256 markPrice, uint256 stopPrice);
    error EquityFloorBreached(int256 equity, uint256 minEquity);

    constructor(address gateway_, address perpsManager_) BaseOrderHook(gateway_, perpsManager_) {}

    /// @notice Sets or clears (price 0) the stop for `marketId` on `account`. `long` names the side it protects.
    function setStopPrice(address account, uint16 marketId, uint128 stopPrice, bool long)
        external
        onlyAccountOwner(account)
    {
        _setStop(account, marketId, stopPrice, long);
    }

    /// @notice Sets or clears (0) the minimum account equity floor (USD, 18 decimals) on `account`
    function setEquityFloor(address account, uint128 minEquity) external onlyAccountOwner(account) {
        minEquities[account] = minEquity;
        emit EquityFloorSet(account, minEquity);
    }

    /// @notice Sets the stop for one market and the account equity floor in one call
    function setConfig(address account, uint16 marketId, uint128 stopPrice, bool long, uint128 minEquity)
        external
        onlyAccountOwner(account)
    {
        _setStop(account, marketId, stopPrice, long);
        minEquities[account] = minEquity;
        emit EquityFloorSet(account, minEquity);
    }

    /// @notice A read: whether the open position in `marketId` has crossed its stop or the account is below its floor.
    ///         It changes nothing. Acting on it needs a reduce-only close from the owner or an existing operator.
    function checkStop(address account, uint16 marketId)
        external
        view
        returns (bool triggered, uint256 mark, uint256 stopPrice, int256 size)
    {
        size = IPerpsManager(perpsManager).getPosition(marketId, account).size;
        mark = markPrice(marketId);
        Stop memory s = stops[account][marketId];
        stopPrice = s.price;
        uint256 floor = minEquities[account];
        bool stopCrossed = _crossed(s, mark) && (s.long ? size > 0 : size < 0);
        bool floorBreached = floor != 0 && equity(account) < int256(floor);
        triggered = stopCrossed || floorBreached;
    }

    /// @notice Refuses early when the order can only open or grow a position on the stop's side
    function beforeOrder(OrderContext calldata ctx, bytes calldata) external view override onlyGateway {
        _checkEquityFloor(ctx.account);
        Stop memory s = stops[ctx.account][ctx.marketId];
        if (s.price == 0 || ctx.sell == s.long) return; // the stop's side is a buy for a long stop, a sell for a short
        int256 size = IPerpsManager(perpsManager).getPosition(ctx.marketId, ctx.account).size;
        if (s.long ? size < 0 : size > 0) return; // shrinks or flips the other side: afterOrder checks the result
        uint256 mark = markPrice(ctx.marketId);
        if (_crossed(s, mark)) revert StopLossTriggered(ctx.marketId, mark, s.price);
    }

    /// @notice Refuses an order that leaves a position on the stop's side past the stop, which covers a flip
    function afterOrder(OrderContext calldata ctx, uint56, int256, int256 sizeAfter, bytes calldata)
        external
        view
        override
        onlyGateway
    {
        _checkEquityFloor(ctx.account);
        Stop memory s = stops[ctx.account][ctx.marketId];
        if (s.price == 0 || ctx.sell == s.long) return;
        if (s.long ? sizeAfter <= 0 : sizeAfter >= 0) return;
        uint256 mark = markPrice(ctx.marketId);
        if (_crossed(s, mark)) revert StopLossTriggered(ctx.marketId, mark, s.price);
    }

    function _setStop(address account, uint16 marketId, uint128 stopPrice, bool long) private {
        stops[account][marketId] = Stop(stopPrice, long);
        emit StopPriceSet(account, marketId, stopPrice, long);
    }

    function _crossed(Stop memory s, uint256 mark) private pure returns (bool) {
        return s.price != 0 && (s.long ? mark <= s.price : mark >= s.price);
    }

    function _checkEquityFloor(address account) private view {
        uint256 floor = minEquities[account];
        if (floor == 0) return;
        int256 eq = equity(account);
        if (eq < int256(floor)) revert EquityFloorBreached(eq, floor);
    }
}
