// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {BaseOrderHook} from "./BaseOrderHook.sol";

/// @title DailyLossHook
/// @notice Funded-account rule: once equity has fallen `maxDailyLoss` below the day's starting equity, no new risk
///         until the next UTC day. Closes still work, because the gateway never runs hooks on reduce-only orders.
/// @dev The day's start is the equity at the first checkpoint of the day: any order, or anyone calling `checkpoint`.
///      A deposit raises equity and so hides loss; a withdrawal counts as loss, unless the owner records the transfer
///      with `recordTransfer` after making it. A deposit made straight to RISEx is not seen until it is recorded.
contract DailyLossHook is BaseOrderHook {
    struct Day {
        uint128 maxDailyLoss; // USD, 18 decimals; 0 = off
        uint64 day; // block.timestamp / 1 days
        int256 startEquity;
    }

    mapping(address account => Day) public days_;

    event LimitSet(address indexed account, uint128 maxDailyLoss);
    event DayStarted(address indexed account, uint64 day, int256 startEquity);
    event TransferRecorded(address indexed account, int256 deltaUsd, int256 startEquity);

    error DailyLossReached(int256 loss, uint256 limit);

    constructor(address gateway_, address perpsManager_) BaseOrderHook(gateway_, perpsManager_) {}

    function setLimit(address account, uint128 maxDailyLoss) external onlyAccountOwner(account) {
        Day storage d = days_[account];
        d.maxDailyLoss = maxDailyLoss;
        _roll(account, d, true);
        emit LimitSet(account, maxDailyLoss);
    }

    /// @notice Adjusts the day's starting equity by a net collateral transfer (`+` deposit, `-` withdrawal, 18 decimals)
    ///         so deposits do not mask trading losses and withdrawals do not count as trading losses. Call it after the
    ///         transfer. If this call starts the day, the starting equity already includes the transfer and is left as is.
    function recordTransfer(address account, int256 deltaUsd) external onlyAccountOwner(account) {
        Day storage d = days_[account];
        if (!_roll(account, d, false)) d.startEquity += deltaUsd;
        emit TransferRecorded(account, deltaUsd, d.startEquity);
    }

    /// @notice Starts the day if it has not started yet. Anyone may call it, typically just after midnight UTC.
    function checkpoint(address account) external {
        _roll(account, days_[account], false);
    }

    /// @notice Equity lost since the day started; negative when up
    function lossToday(address account) public view returns (int256) {
        Day storage d = days_[account];
        if (d.day != uint64(block.timestamp / 1 days)) return 0;
        return d.startEquity - equity(account);
    }

    function beforeOrder(OrderContext calldata ctx, bytes calldata) external override onlyGateway {
        Day storage d = days_[ctx.account];
        if (d.maxDailyLoss == 0) return;
        _roll(ctx.account, d, false);
        _check(ctx.account, d);
    }

    /// @notice An order whose own fees or slippage cross the line is undone too
    function afterOrder(OrderContext calldata ctx, uint56, int256, int256, bytes calldata)
        external
        view
        override
        onlyGateway
    {
        Day storage d = days_[ctx.account];
        if (d.maxDailyLoss == 0) return;
        _check(ctx.account, d);
    }

    function _check(address account, Day storage d) private view {
        int256 loss = d.startEquity - equity(account);
        if (loss >= int256(uint256(d.maxDailyLoss))) revert DailyLossReached(loss, d.maxDailyLoss);
    }

    /// @return started true when this call started a new day (or `force` reset it)
    function _roll(address account, Day storage d, bool force) private returns (bool started) {
        uint64 today = uint64(block.timestamp / 1 days);
        if (!force && d.day == today) return false;
        d.day = today;
        d.startEquity = equity(account);
        emit DayStarted(account, today, d.startEquity);
        return true;
    }
}
