// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {console2} from "forge-std/console2.sol";
import {TestnetSetup, IRouterV1} from "./TestnetSetup.sol";
import {HookGateway} from "../../src/hooks/HookGateway.sol";
import {GatewaySubAccount} from "../../src/hooks/GatewaySubAccount.sol";
import {RisexOrderLib} from "../../src/hooks/RisexOrderLib.sol";
import {RiskCapHook} from "../../src/hooks/examples/RiskCapHook.sol";
import {DailyLossHook} from "../../src/hooks/examples/DailyLossHook.sol";
import {DelegateCapHook} from "../../src/hooks/examples/DelegateCapHook.sol";
import {IPerpsManager} from "../../src/core/interfaces/IPerpsManager.sol";
import {
    NoopHook,
    HookLog,
    RecorderHook,
    RevertHook,
    GasBurnHook,
    ReentryHook,
    HijackHook
} from "./TestHooks.sol";

interface IProxyAdmin49 {
    function upgradeAndCall(address proxy, address implementation, bytes calldata data) external payable;
    function getProxyImplementation(address proxy) external view returns (address);
    function owner() external view returns (address);
}

contract HookGatewayBase is TestnetSetup {
    address constant PROXY_ADMIN = 0x515a3B0B71819F7FE72B7C0FeE9A6f789000708C;
    address constant DEPLOYER = 0x8E2f075B24Fd64f3E4d0ccab1ade2646AdA9ABAb;

    HookGateway gw;
    GatewaySubAccount account;
    address owner = makeAddr("owner");
    address delegate = makeAddr("delegate");
    RiskCapHook riskCap;
    DailyLossHook dailyLoss;
    DelegateCapHook delegateCap;

    function setUp() public virtual override {
        super.setUp();
        HookGateway impl = new HookGateway(ROUTER, PERPS_MANAGER);
        vm.prank(DEPLOYER);
        IProxyAdmin49(PROXY_ADMIN).upgradeAndCall(HOOKS_PROXY, address(impl), abi.encodeCall(HookGateway.initialize, ()));
        gw = HookGateway(HOOKS_PROXY);
        account = new GatewaySubAccount(address(gw), COLLATERAL_MANAGER, owner);
        fundRisex(address(account), 1_000e6);
        riskCap = new RiskCapHook(address(gw), PERPS_MANAGER);
        dailyLoss = new DailyLossHook(address(gw), PERPS_MANAGER);
        delegateCap = new DelegateCapHook(address(gw), PERPS_MANAGER);
        vm.label(address(gw), "HookGateway");
        vm.label(address(account), "GatewaySubAccount");
        if (grantRole()) grantOrderRole(address(gw));
    }

    function grantRole() internal pure virtual returns (bool) {
        return true;
    }

    function _hooks(address a) internal pure returns (address[] memory l) {
        l = new address[](1);
        l[0] = a;
    }

    function _hooks(address a, address b) internal pure returns (address[] memory l) {
        l = new address[](2);
        l[0] = a;
        l[1] = b;
    }

    function setHooks(address[] memory l) internal {
        vm.prank(owner);
        account.setHooks(l);
    }

    function buy(uint256 usd) internal view returns (uint88) {
        return ioc(ETH, false, stepsFor(ETH, usd), 50, false);
    }

    function place(address caller, uint88 data) internal returns (uint56 id) {
        vm.prank(caller);
        id = gw.placeOrder(address(account), data, new bytes[](0));
    }

    /// @notice Reduce-only IOC that closes the whole ETH position
    function closeAll(address caller) internal {
        int256 s = size(ETH, address(account));
        uint256 abs = s < 0 ? uint256(-s) : uint256(s);
        uint32 steps = uint32(abs / cfg(ETH).stepSize);
        uint88 data = ioc(ETH, s > 0, steps, 50, true);
        place(caller, data);
    }
}

contract HookGatewayCoreTest is HookGatewayBase {
    function test_upgradeLandedOnProxy3() public {
        assertEq(gw.router(), ROUTER);
        assertEq(gw.authDomainSeparator(), authDomainSeparator());
        vm.expectRevert();
        gw.initialize();
    }

    function test_openAndCloseWithoutHooks() public {
        place(owner, buy(200e18));
        assertGt(size(ETH, address(account)), 0);
        closeAll(owner);
        assertEq(size(ETH, address(account)), 0);
    }

    function test_strangerCannotTrade() public {
        uint88 data = buy(200e18);
        vm.prank(delegate);
        vm.expectRevert(abi.encodeWithSelector(HookGateway.NotTrader.selector, address(account), delegate));
        gw.placeOrder(address(account), data, new bytes[](0));
    }

    function test_onlyAccountSetsItsHooks() public {
        // A stranger's setHooks writes the stranger's own list, never the account's
        vm.prank(delegate);
        gw.setHooks(_hooks(address(new RevertHook())));
        assertEq(gw.hooksOf(address(account)).length, 0);
        vm.prank(delegate);
        vm.expectRevert(GatewaySubAccount.NotOwner.selector);
        account.setHooks(_hooks(address(1)));
    }

    function test_hookListLimits() public {
        address n = address(new NoopHook());
        vm.expectRevert(abi.encodeWithSelector(HookGateway.DuplicateHook.selector, n));
        setHooks(_hooks(n, n));
        address[] memory nine = new address[](9);
        for (uint256 i; i < 9; ++i) nine[i] = address(new NoopHook());
        vm.expectRevert(HookGateway.TooManyHooks.selector);
        setHooks(nine);
    }

    function test_hookDataLengthMustMatch() public {
        setHooks(_hooks(address(new NoopHook())));
        uint88 data = buy(200e18);
        vm.prank(owner);
        vm.expectRevert(HookGateway.HookDataLength.selector);
        gw.placeOrder(address(account), data, new bytes[](2));
    }

    function test_cancelRestingOrder() public {
        uint88 data = restingLimit(ETH, false, stepsFor(ETH, 100e18), mark(ETH) * 9_950 / 10_000);
        place(owner, data);
        assertEq(IPerpsManager(PERPS_MANAGER).getTotalOpenOrders(ETH, address(account)), 1);
        uint40 resting = IPerpsManager(PERPS_MANAGER).getOpenOrders(ETH, address(account), 0, 1)[0];
        vm.prank(owner);
        gw.cancelOrder(address(account), ETH, resting);
        assertEq(IPerpsManager(PERPS_MANAGER).getTotalOpenOrders(ETH, address(account)), 0);
    }

    function test_updateLeverageOwnerOnly() public {
        vm.prank(owner);
        gw.updateLeverage(address(account), ETH, 5);
        assertEq(IPerpsManager(PERPS_MANAGER).getLeverage(ETH, address(account)), 5e18);
        vm.prank(owner);
        account.setOperator(delegate, true);
        vm.prank(delegate);
        vm.expectRevert(abi.encodeWithSelector(HookGateway.NotTrader.selector, address(account), delegate));
        gw.updateLeverage(address(account), ETH, 10);
    }

    function test_afterHookSeesTheFill() public {
        HookLog log = new HookLog();
        RecorderHook r = new RecorderHook(log, "r");
        setHooks(_hooks(address(r)));
        place(owner, buy(200e18));
        assertEq(r.lastBefore(), 0);
        assertGt(r.lastAfter(), 0);
        assertEq(r.lastAfter(), size(ETH, address(account)));
    }

    function test_hookDataReachesEachHook() public {
        HookLog log = new HookLog();
        RecorderHook a = new RecorderHook(log, "a");
        RecorderHook b = new RecorderHook(log, "b");
        setHooks(_hooks(address(a), address(b)));
        bytes[] memory hd = new bytes[](2);
        hd[0] = "for a";
        hd[1] = "for b";
        uint88 data = buy(200e18);
        vm.prank(owner);
        gw.placeOrder(address(account), data, hd);
        assertEq(a.lastData(), "for a");
        assertEq(b.lastData(), "for b");
    }

    function test_gasPerHook() public {
        uint256[4] memory counts = [uint256(0), 1, 3, 8];
        place(owner, buy(200e18)); // warm the account at RISEx so the first row is not a cold first order
        closeAll(owner);
        for (uint256 k; k < counts.length; ++k) {
            address[] memory l = new address[](counts[k]);
            for (uint256 i; i < counts[k]; ++i) l[i] = address(new NoopHook());
            setHooks(l);
            uint88 data = buy(200e18);
            vm.prank(owner);
            uint256 g = gasleft();
            gw.placeOrder(address(account), data, new bytes[](0));
            uint256 used = g - gasleft();
            console2.log("noop hooks", counts[k], "gateway gas", used);
            closeAll(owner);
        }
    }
}

contract HookGatewayOrderingTest is HookGatewayBase {
    HookLog hlog;
    RecorderHook a;
    RecorderHook b;

    function setUp() public override {
        super.setUp();
        hlog = new HookLog();
        a = new RecorderHook(hlog, "a");
        b = new RecorderHook(hlog, "b");
        setHooks(_hooks(address(a), address(b)));
    }

    function test_runsInRegistrationOrder() public {
        place(owner, buy(200e18));
        bytes32[] memory e = hlog.all();
        assertEq(e.length, 4);
        assertEq(e[0], keccak256(abi.encode(bytes32("a"), "before")));
        assertEq(e[1], keccak256(abi.encode(bytes32("b"), "before")));
        assertEq(e[2], keccak256(abi.encode(bytes32("a"), "after")));
        assertEq(e[3], keccak256(abi.encode(bytes32("b"), "after")));
    }

    function test_reorderChangesWhoRefusesFirst() public {
        a.set(true, false);
        b.set(true, false);
        uint88 data = buy(200e18);
        vm.prank(owner);
        vm.expectRevert(abi.encodeWithSelector(RecorderHook.Denied.selector, bytes32("a")));
        gw.placeOrder(address(account), data, new bytes[](0));
        setHooks(_hooks(address(b), address(a)));
        vm.prank(owner);
        vm.expectRevert(abi.encodeWithSelector(RecorderHook.Denied.selector, bytes32("b")));
        gw.placeOrder(address(account), data, new bytes[](0));
    }

    function test_afterRefusalUndoesTheFill() public {
        b.set(false, true);
        uint88 data = buy(200e18);
        vm.prank(owner);
        vm.expectRevert(abi.encodeWithSelector(RecorderHook.Denied.selector, bytes32("b")));
        gw.placeOrder(address(account), data, new bytes[](0));
        assertEq(size(ETH, address(account)), 0);
    }

    function test_reduceOnlySkipsHooks() public {
        place(owner, buy(200e18));
        uint256 before = hlog.all().length;
        closeAll(owner);
        assertEq(hlog.all().length, before);
    }
}

contract HookGatewaySafetyTest is HookGatewayBase {
    function test_revertingHookCannotBlockClose() public {
        place(owner, buy(200e18));
        setHooks(_hooks(address(new RevertHook())));
        uint88 data = buy(200e18);
        vm.prank(owner);
        vm.expectRevert("always");
        gw.placeOrder(address(account), data, new bytes[](0));
        closeAll(owner);
        assertEq(size(ETH, address(account)), 0);
    }

    function test_gasBurningHookCannotBlockClose() public {
        place(owner, buy(200e18));
        setHooks(_hooks(address(new GasBurnHook())));
        uint88 data = buy(200e18);
        vm.prank(owner);
        (bool ok,) = address(gw).call{gas: 5_000_000}(
            abi.encodeCall(HookGateway.placeOrder, (address(account), data, new bytes[](0)))
        );
        assertFalse(ok, "gas burner should stop opens");
        uint256 g = gasleft();
        closeAll(owner);
        console2.log("close gas with a gas-burning hook attached", g - gasleft());
        assertEq(size(ETH, address(account)), 0);
    }

    function test_brokenHookCanBeRemoved() public {
        setHooks(_hooks(address(new GasBurnHook())));
        setHooks(new address[](0));
        place(owner, buy(200e18));
        assertGt(size(ETH, address(account)), 0);
    }

    function test_hookCannotReenter() public {
        setHooks(_hooks(address(new ReentryHook())));
        uint88 data = buy(200e18);
        vm.prank(owner);
        vm.expectRevert(HookGateway.Reentrant.selector);
        gw.placeOrder(address(account), data, new bytes[](0));
    }

    /// @notice A role-14 hook cannot use the gateway's approval: there is none before the router call, and it is
    ///         cleared before the after-hooks run
    function test_hookCannotHijackTheApproval() public {
        HijackHook h = new HijackHook(ROUTER, authDomainSeparator(), AUTH);
        grantOrderRole(address(h));
        h.setData(buy(300e18));
        setHooks(_hooks(address(h)));
        place(owner, buy(200e18));
        assertFalse(h.beforeAccepted());
        assertFalse(h.afterAccepted());
    }

    /// @notice A relayer with role 14 cannot place an order for the account outside the gateway, by any permit type
    function test_noBypassOutsideTheGateway() public {
        address relayer = makeAddr("relayer");
        grantOrderRole(relayer);
        uint88 data = buy(200e18);
        // ERC-1271 permit: the account refuses, nothing is approved outside the gateway's router call
        bytes memory p1271 = RisexOrderLib.placePayload(
            data, RisexOrderLib.permit1271(address(account), uint32(block.timestamp + 60), 0, 3)
        );
        vm.prank(relayer);
        vm.expectRevert();
        IRouterV1(ROUTER).placePerpsOrder(p1271);
        // ECDSA permit (flag 0x01) with some key: the recovered signer is not the account or its session key
        (address k, uint256 kp) = makeAddrAndKey("someKey");
        k;
        bytes32 digest = RisexOrderLib.witnessDigest(
            authDomainSeparator(),
            address(account),
            ROUTER,
            keccak256(abi.encode(RisexOrderLib.PLACE_ACTION, uint8(0x01), data, uint16(0), uint64(0), uint16(0))),
            0,
            4,
            uint32(block.timestamp + 60)
        );
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(kp, digest);
        bytes memory pEcdsa = abi.encodePacked(
            RisexOrderLib.header(0x01),
            bytes11(data),
            address(account),
            uint32(block.timestamp + 60),
            uint48(0),
            uint8(4),
            r,
            bytes32(uint256(s) | (uint256(v - 27) << 255))
        );
        vm.prank(relayer);
        vm.expectRevert();
        IRouterV1(ROUTER).placePerpsOrder(pEcdsa);
        // PermitSingle (flag 0x08): the account never granted a budget
        vm.prank(relayer);
        vm.expectRevert();
        IRouterV1(ROUTER).placePerpsOrder(abi.encodePacked(RisexOrderLib.header(0x08), bytes11(data), address(account)));
        assertEq(size(ETH, address(account)), 0);
    }

    function test_isValidSignatureRefusesOutsideGateway() public view {
        assertEq(account.isValidSignature(keccak256("x"), ""), bytes4(0xffffffff));
        assertEq(account.isValidSignature(bytes32(0), ""), bytes4(0xffffffff));
    }
}

contract HookGatewayNoRoleTest is HookGatewayBase {
    function grantRole() internal pure override returns (bool) {
        return false;
    }

    function test_nothingTradesWithoutRole14() public {
        assertFalse(hasOrderRole(address(gw)));
        uint88 data = buy(200e18);
        vm.prank(owner);
        vm.expectRevert(abi.encodeWithSignature("AccessManagedUnauthorized(address)", address(gw)));
        gw.placeOrder(address(account), data, new bytes[](0));
        vm.prank(owner);
        vm.expectRevert(abi.encodeWithSignature("AccessManagedUnauthorized(address)", address(gw)));
        gw.cancelOrder(address(account), ETH, 1);
        vm.prank(owner);
        vm.expectRevert(abi.encodeWithSignature("AccessManagedUnauthorized(address)", address(gw)));
        gw.updateLeverage(address(account), ETH, 5);
    }

    function test_hookConfigWorksWithoutRole() public {
        setHooks(_hooks(address(riskCap)));
        vm.prank(owner);
        riskCap.setCap(address(account), 100e18, 20_000);
        assertEq(gw.hooksOf(address(account))[0], address(riskCap));
    }
}

contract RiskCapHookTest is HookGatewayBase {
    function setUp() public override {
        super.setUp();
        setHooks(_hooks(address(riskCap)));
    }

    function test_ownerOnlyConfig() public {
        vm.prank(delegate);
        vm.expectRevert();
        riskCap.setCap(address(account), 1, 1);
    }

    function test_allowsWithinCaps() public {
        vm.prank(owner);
        riskCap.setCap(address(account), 1_000e18, 20_000); // $1,000 per order, 2x
        place(owner, buy(500e18));
        assertGt(size(ETH, address(account)), 0);
    }

    function test_blocksLargeOrderBeforeSending() public {
        vm.prank(owner);
        riskCap.setCap(address(account), 300e18, 0);
        uint88 data = buy(500e18);
        vm.prank(owner);
        vm.expectPartialRevert(RiskCapHook.OrderTooLarge.selector);
        gw.placeOrder(address(account), data, new bytes[](0));
    }

    function test_blocksLeverageAfterFill() public {
        vm.prank(owner);
        riskCap.setCap(address(account), 0, 5_000); // 0.5x of $1,000 equity
        uint88 data = buy(800e18);
        vm.prank(owner);
        vm.expectPartialRevert(RiskCapHook.LeverageTooHigh.selector);
        gw.placeOrder(address(account), data, new bytes[](0));
        assertEq(size(ETH, address(account)), 0);
        place(owner, buy(300e18));
        assertGt(size(ETH, address(account)), 0);
    }
}

contract DailyLossHookTest is HookGatewayBase {
    function setUp() public override {
        super.setUp();
        setHooks(_hooks(address(dailyLoss)));
        vm.prank(owner);
        dailyLoss.setLimit(address(account), 20e18); // $20 a day
    }

    function test_allowsUntilLimit() public {
        place(owner, buy(200e18));
        assertGt(size(ETH, address(account)), 0);
        assertLt(dailyLoss.lossToday(address(account)), 20e18);
    }

    function test_blocksNewRiskAfterLossButClosesWork() public {
        place(owner, buy(200e18));
        // Equity falls $25 (a withdrawal counts as loss, standing in for a losing trade)
        vm.prank(owner);
        account.withdraw(owner, USDC, 25e6);
        uint88 data = buy(100e18);
        vm.prank(owner);
        vm.expectPartialRevert(DailyLossHook.DailyLossReached.selector);
        gw.placeOrder(address(account), data, new bytes[](0));
        closeAll(owner);
        assertEq(size(ETH, address(account)), 0);
    }

    function test_afterCheckCatchesTheCrossingOrder() public {
        // $19 down: the before-check passes; a $200 round trip's fees and spread push it over
        vm.prank(owner);
        account.withdraw(owner, USDC, 19_990_000);
        uint88 data = buy(5_000e18);
        vm.prank(owner);
        try gw.placeOrder(address(account), data, new bytes[](0)) {
            // fill cost under $0.01: acceptable, nothing crossed
            assertLt(dailyLoss.lossToday(address(account)), 20e18);
        } catch (bytes memory err) {
            assertEq(bytes4(err), DailyLossHook.DailyLossReached.selector);
            assertEq(size(ETH, address(account)), 0);
        }
    }

    /// @notice RISEx reverts equity reads for an account with no deposit; the hook treats it as zero
    function test_limitOnUnregisteredAccount() public {
        GatewaySubAccount fresh = new GatewaySubAccount(address(gw), COLLATERAL_MANAGER, owner);
        vm.prank(owner);
        dailyLoss.setLimit(address(fresh), 20e18);
        (,, int256 start) = dailyLoss.days_(address(fresh));
        assertEq(start, 0);
    }

    function test_onlyOwnerSetsLimit() public {
        vm.prank(delegate);
        vm.expectRevert();
        dailyLoss.setLimit(address(account), 0);
    }
}

contract DelegateCapHookTest is HookGatewayBase {
    function setUp() public override {
        super.setUp();
        setHooks(_hooks(address(delegateCap)));
        vm.startPrank(owner);
        account.setOperator(delegate, true);
        // ETH only, $300 per order, $500 in total, one day
        delegateCap.setCap(address(account), delegate, uint32(block.timestamp + 1 days), uint64(1) << ETH, 300e18, 500e18);
        vm.stopPrank();
    }

    function test_delegateTradesWithinCap() public {
        place(delegate, buy(200e18));
        assertGt(size(ETH, address(account)), 0);
        (,,,, uint96 spent) = delegateCap.caps(address(account), delegate);
        assertGt(spent, 0);
    }

    function test_delegateBlockedOverOrderCap() public {
        uint88 data = buy(400e18);
        vm.prank(delegate);
        vm.expectPartialRevert(DelegateCapHook.OrderTooLarge.selector);
        gw.placeOrder(address(account), data, new bytes[](0));
    }

    function test_delegateBlockedOverBudget() public {
        place(delegate, buy(250e18));
        uint88 data = buy(280e18);
        vm.prank(delegate);
        vm.expectPartialRevert(DelegateCapHook.BudgetExceeded.selector);
        gw.placeOrder(address(account), data, new bytes[](0));
    }

    function test_delegateBlockedOnOtherMarket() public {
        uint88 data = ioc(BTC, false, stepsFor(BTC, 100e18), 50, false);
        vm.prank(delegate);
        vm.expectRevert(abi.encodeWithSelector(DelegateCapHook.MarketNotAllowed.selector, BTC));
        gw.placeOrder(address(account), data, new bytes[](0));
    }

    function test_revokedDelegateCanStillClose() public {
        place(delegate, buy(200e18));
        vm.prank(owner);
        delegateCap.setCap(address(account), delegate, 0, 0, 0, 0);
        uint88 data = buy(100e18);
        vm.prank(delegate);
        vm.expectRevert(abi.encodeWithSelector(DelegateCapHook.DelegateNotAllowed.selector, delegate));
        gw.placeOrder(address(account), data, new bytes[](0));
        closeAll(delegate);
        assertEq(size(ETH, address(account)), 0);
    }

    function test_ownerIsNotCapped() public {
        place(owner, buy(800e18));
        assertGt(size(ETH, address(account)), 0);
    }

    function test_removedOperatorIsOut() public {
        vm.prank(owner);
        account.setOperator(delegate, false);
        uint88 data = buy(100e18);
        vm.prank(delegate);
        vm.expectRevert(abi.encodeWithSelector(HookGateway.NotTrader.selector, address(account), delegate));
        gw.placeOrder(address(account), data, new bytes[](0));
    }

    /// @notice All three example hooks at once, in one order
    function test_threeHooksTogether() public {
        setHooks(_hooks3());
        vm.startPrank(owner);
        riskCap.setCap(address(account), 1_000e18, 30_000);
        dailyLoss.setLimit(address(account), 50e18);
        vm.stopPrank();
        place(delegate, buy(200e18));
        assertGt(size(ETH, address(account)), 0);
        closeAll(delegate);
        assertEq(size(ETH, address(account)), 0);
    }

    function _hooks3() internal view returns (address[] memory l) {
        l = new address[](3);
        l[0] = address(delegateCap);
        l[1] = address(riskCap);
        l[2] = address(dailyLoss);
    }
}
