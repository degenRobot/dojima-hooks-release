// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {HookGatewayBase} from "./HookGateway.t.sol";
import {StopLossHook} from "../../src/hooks/examples/StopLossHook.sol";
import {DailyLossHook} from "../../src/hooks/examples/DailyLossHook.sol";
import {RiskCapHook} from "../../src/hooks/examples/RiskCapHook.sol";
import {BaseOrderHook} from "../../src/hooks/examples/BaseOrderHook.sol";

contract StopLossHookTest is HookGatewayBase {
    StopLossHook stopLoss;

    function setUp() public override {
        super.setUp();
        stopLoss = new StopLossHook(address(gw), PERPS_MANAGER);
        setHooks(_hooks(address(stopLoss)));
    }

    function test_ownerOnlyConfig() public {
        vm.prank(delegate);
        vm.expectRevert();
        stopLoss.setStopPrice(address(account), ETH, 1_500e18, true);

        vm.prank(delegate);
        vm.expectRevert();
        stopLoss.setEquityFloor(address(account), 900e18);

        vm.prank(delegate);
        vm.expectRevert();
        stopLoss.setConfig(address(account), ETH, 1_500e18, true, 900e18);
    }

    function test_allowsOrderAboveStopAndEquityFloor() public {
        uint256 m = mark(ETH);
        vm.prank(owner);
        stopLoss.setConfig(address(account), ETH, uint128(m * 90 / 100), true, 900e18);

        place(owner, buy(200e18));
        assertGt(size(ETH, address(account)), 0);

        (bool triggered, uint256 currentMark, uint256 configuredStop, int256 posSize) =
            stopLoss.checkStop(address(account), ETH);
        assertFalse(triggered);
        assertEq(currentMark, m);
        assertEq(configuredStop, uint128(m * 90 / 100));
        assertGt(posSize, 0);
    }

    function test_blocksLongWhenMarkAtOrBelowStopPrice() public {
        uint256 m = mark(ETH);
        uint128 stop = uint128(m + 10e18);
        vm.prank(owner);
        stopLoss.setStopPrice(address(account), ETH, stop, true);

        uint88 data = buy(200e18);
        vm.prank(owner);
        vm.expectRevert(abi.encodeWithSelector(StopLossHook.StopLossTriggered.selector, ETH, m, uint256(stop)));
        gw.placeOrder(address(account), data, new bytes[](0));
    }

    /// @notice A short stop at or below mark refuses a new short; a long stop at the same price does not
    function test_blocksShortWhenMarkAtOrAboveShortStop() public {
        uint256 m = mark(ETH);
        uint128 stop = uint128(m - 10e18);
        vm.prank(owner);
        stopLoss.setStopPrice(address(account), ETH, stop, false);

        uint88 sellData = ioc(ETH, true, stepsFor(ETH, 200e18), 50, false);
        vm.prank(owner);
        vm.expectRevert(abi.encodeWithSelector(StopLossHook.StopLossTriggered.selector, ETH, m, uint256(stop)));
        gw.placeOrder(address(account), sellData, new bytes[](0));

        vm.prank(owner);
        stopLoss.setStopPrice(address(account), ETH, stop, true);
        place(owner, sellData);
        assertLt(size(ETH, address(account)), 0);
    }

    /// @notice The review case: a long stop below mark, buy, close all, then a plain short must go through
    function test_longStopDoesNotBlockShortAfterClose() public {
        uint256 m = mark(ETH);
        uint128 stop = uint128(m * 90 / 100);
        vm.prank(owner);
        stopLoss.setStopPrice(address(account), ETH, stop, true);

        place(owner, buy(200e18));
        assertGt(size(ETH, address(account)), 0);
        closeAll(owner);
        assertEq(size(ETH, address(account)), 0);

        place(owner, ioc(ETH, true, stepsFor(ETH, 200e18), 50, false));
        assertLt(size(ETH, address(account)), 0);
        // Adding to the short is fine too: the stop protects longs only
        place(owner, ioc(ETH, true, stepsFor(ETH, 100e18), 50, false));
        (bool triggered,,,) = stopLoss.checkStop(address(account), ETH);
        assertFalse(triggered);
    }

    /// @notice Flipping long to short in one order is allowed by a long stop; flipping short to long past it is not
    function test_flip() public {
        uint256 m = mark(ETH);
        vm.prank(owner);
        stopLoss.setStopPrice(address(account), ETH, uint128(m * 90 / 100), true);

        place(owner, buy(600e18));
        int256 longSize = size(ETH, address(account));
        assertGt(longSize, 0);

        // Sell twice the long: ends short
        uint32 steps = uint32(uint256(longSize) / cfg(ETH).stepSize) * 2;
        place(owner, ioc(ETH, true, steps, 50, false));
        assertLt(size(ETH, address(account)), 0);

        // Now a crossed long stop: a buy that flips the short into a long is undone in afterOrder
        uint128 crossed = uint128(m + 10e18);
        vm.prank(owner);
        stopLoss.setStopPrice(address(account), ETH, crossed, true);
        int256 shortSize = size(ETH, address(account));
        uint32 flipSteps = uint32(uint256(-shortSize) / cfg(ETH).stepSize) * 2;
        uint88 flip = ioc(ETH, false, flipSteps, 50, false);
        vm.prank(owner);
        vm.expectRevert(abi.encodeWithSelector(StopLossHook.StopLossTriggered.selector, ETH, m, uint256(crossed)));
        gw.placeOrder(address(account), flip, new bytes[](0));
        assertEq(size(ETH, address(account)), shortSize);

        // A buy that only shrinks the short is not refused by the long stop
        place(owner, ioc(ETH, false, cfg(ETH).minOrderStep, 50, false));
        assertLt(size(ETH, address(account)), 0);
        assertGt(size(ETH, address(account)), shortSize);
    }

    /// @notice The stop hook alongside the three deployed example hooks, in one order list
    function test_withOtherHooks() public {
        uint256 m = mark(ETH);
        address[] memory l = new address[](4);
        l[0] = address(delegateCap);
        l[1] = address(riskCap);
        l[2] = address(dailyLoss);
        l[3] = address(stopLoss);
        setHooks(l);
        vm.startPrank(owner);
        riskCap.setCap(address(account), 1_000e18, 30_000);
        dailyLoss.setLimit(address(account), 50e18);
        stopLoss.setStopPrice(address(account), ETH, uint128(m * 90 / 100), true);
        vm.stopPrank();

        place(owner, buy(200e18));
        assertGt(size(ETH, address(account)), 0);
        closeAll(owner);
        place(owner, ioc(ETH, true, stepsFor(ETH, 200e18), 50, false));
        assertLt(size(ETH, address(account)), 0);
        closeAll(owner);
        assertEq(size(ETH, address(account)), 0);

        // RiskCapHook refuses an oversized order before StopLossHook is asked
        uint88 big = buy(1_200e18);
        vm.prank(owner);
        vm.expectPartialRevert(RiskCapHook.OrderTooLarge.selector);
        gw.placeOrder(address(account), big, new bytes[](0));

        // A crossed long stop refuses a long that passes every other hook
        uint128 crossed = uint128(m + 10e18);
        vm.prank(owner);
        stopLoss.setStopPrice(address(account), ETH, crossed, true);
        uint88 small = buy(200e18);
        vm.prank(owner);
        vm.expectRevert(abi.encodeWithSelector(StopLossHook.StopLossTriggered.selector, ETH, m, uint256(crossed)));
        gw.placeOrder(address(account), small, new bytes[](0));
    }

    function test_blocksWhenEquityBelowFloorAndAllowsReduceOnlyClose() public {
        place(owner, buy(200e18));
        assertGt(size(ETH, address(account)), 0);

        // Set equity floor above current ~$1,000 equity to simulate drawdown below floor
        vm.prank(owner);
        stopLoss.setEquityFloor(address(account), 1_050e18);

        (bool triggered,,,) = stopLoss.checkStop(address(account), ETH);
        assertTrue(triggered);

        uint88 data = buy(100e18);
        vm.prank(owner);
        vm.expectPartialRevert(StopLossHook.EquityFloorBreached.selector);
        gw.placeOrder(address(account), data, new bytes[](0));

        // Reduce-only close always bypasses hooks and succeeds
        closeAll(owner);
        assertEq(size(ETH, address(account)), 0);
    }

    function test_checkStopAndOperatorKeeperClose() public {
        uint256 m = mark(ETH);
        vm.startPrank(owner);
        account.setOperator(delegate, true);
        stopLoss.setStopPrice(address(account), ETH, uint128(m * 90 / 100), true);
        vm.stopPrank();

        place(owner, buy(200e18));
        assertGt(size(ETH, address(account)), 0);

        // Raise stop above current mark to simulate mark crossing below the long stop
        uint128 crossedStop = uint128(m + 5e18);
        vm.prank(owner);
        stopLoss.setStopPrice(address(account), ETH, crossedStop, true);

        (bool triggered, uint256 currentMark, uint256 stopPx, int256 posSize) =
            stopLoss.checkStop(address(account), ETH);
        assertTrue(triggered);
        assertEq(currentMark, m);
        assertEq(stopPx, crossedStop);
        assertGt(posSize, 0);

        // New risk is refused
        uint88 addRisk = buy(100e18);
        vm.prank(owner);
        vm.expectRevert(abi.encodeWithSelector(StopLossHook.StopLossTriggered.selector, ETH, m, uint256(crossedStop)));
        gw.placeOrder(address(account), addRisk, new bytes[](0));

        // Operator/keeper closes the position via reduceOnly order
        closeAll(delegate);
        assertEq(size(ETH, address(account)), 0);
    }

    function test_dailyLossRecordTransferNetDeposits() public {
        setHooks(_hooks(address(dailyLoss)));
        vm.prank(owner);
        dailyLoss.setLimit(address(account), 20e18);

        // Owner withdraws $25 and records the withdrawal so it does not count as trading loss
        vm.startPrank(owner);
        account.withdraw(owner, USDC, 25e6);
        dailyLoss.recordTransfer(address(account), -25e18);
        vm.stopPrank();

        assertEq(dailyLoss.lossToday(address(account)), 0);
        place(owner, buy(100e18));
        assertGt(size(ETH, address(account)), 0);
        closeAll(owner);

        // Unrecorded withdrawal of $25 triggers the $20 daily loss limit
        vm.prank(owner);
        account.withdraw(owner, USDC, 25e6);
        uint88 data = buy(100e18);
        vm.prank(owner);
        vm.expectPartialRevert(DailyLossHook.DailyLossReached.selector);
        gw.placeOrder(address(account), data, new bytes[](0));
    }

    /// @notice The day's first call: `_roll` already counts the withdrawal, so recording it must not count it again
    function test_dailyLossRecordTransferOnNewDay() public {
        setHooks(_hooks(address(dailyLoss)));
        vm.prank(owner);
        dailyLoss.setLimit(address(account), 20e18);

        vm.warp(block.timestamp + 1 days);
        vm.startPrank(owner);
        account.withdraw(owner, USDC, 25e6);
        dailyLoss.recordTransfer(address(account), -25e18);
        vm.stopPrank();

        assertEq(dailyLoss.lossToday(address(account)), 0);
        (,, int256 start) = dailyLoss.days_(address(account));
        assertEq(start, dailyLoss.equity(address(account)));
    }

    function test_dailyLossRecordTransferOwnerOnly() public {
        vm.prank(delegate);
        vm.expectRevert(BaseOrderHook.NotAccountOwner.selector);
        dailyLoss.recordTransfer(address(account), -25e18);
    }
}
