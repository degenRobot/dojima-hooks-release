// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {console2} from "forge-std/console2.sol";
import {TestnetSetup, IRouterV1} from "./TestnetSetup.sol";
import {RisexOrderLib} from "../../src/hooks/RisexOrderLib.sol";
import {IPerpsManager} from "../../src/core/interfaces/IPerpsManager.sol";
import {IRISExAuthorization} from "../../src/core/interfaces/IRISExAuthorization.sol";

/// @notice Account that answers ERC-1271 only for the digest its gateway approved in this transaction
contract ProbeAccount {
    ProbeGateway public immutable gateway;

    constructor(ProbeGateway g) {
        gateway = g;
    }

    function isValidSignature(bytes32 hash, bytes calldata) external view returns (bytes4) {
        return gateway.approved() == hash && hash != 0 ? bytes4(0x1626ba7e) : bytes4(0xffffffff);
    }
}

/// @notice Minimal role-14 relayer: builds the permit, approves the digest in transient storage, calls the router
contract ProbeGateway {
    address constant ROUTER = 0x980b8621b8e03c3F396E1dc34C00B14D84f2a20F;
    address constant PERPS_MANAGER = 0x6B3cb699940a1A1814c71b8260a01eaC86f26572;
    address constant AUTH = 0x6DA86F486b5E6536358F5b122dBe184522CA0eE3;
    bytes32 immutable domain;

    int256 public sizeBefore;
    int256 public sizeAfter;
    uint256 public routerGas;

    constructor(bytes32 d) {
        domain = d;
    }

    function approved() external view returns (bytes32 h) {
        assembly {
            h := tload(0)
        }
    }

    function _freeNonce(address account) internal view returns (uint48 anchor, uint8 bitmap) {
        uint256 used;
        (anchor, used) = IRISExAuthorization(AUTH).getNonceState(account);
        for (uint256 i; i < 208; ++i) {
            if ((used >> i) & 1 == 0) return (anchor, uint8(i));
        }
        return (anchor + 1, 0);
    }

    function place(address account, uint88 data, bool approve) external returns (uint56 id) {
        (uint48 anchor, uint8 bitmap) = _freeNonce(account);
        uint32 deadline = uint32(block.timestamp + 60);
        bytes32 digest = RisexOrderLib.witnessDigest(
            domain, account, ROUTER, RisexOrderLib.placeHash(data), anchor, bitmap, deadline
        );
        if (approve) {
            assembly {
                tstore(0, digest)
            }
        }
        uint16 market = RisexOrderLib.decode(data).marketId;
        sizeBefore = IPerpsManager(PERPS_MANAGER).getPosition(market, account).size;
        uint256 g = gasleft();
        id = IRouterV1(ROUTER).placePerpsOrder(
            RisexOrderLib.placePayload(data, RisexOrderLib.permit1271(account, deadline, anchor, bitmap))
        );
        routerGas = g - gasleft();
        sizeAfter = IPerpsManager(PERPS_MANAGER).getPosition(market, account).size;
        assembly {
            tstore(0, 0)
        }
    }

    function placeForSelf(uint88 data) external returns (uint56) {
        return IRouterV1(ROUTER).placePerpsOrder(abi.encodePacked(RisexOrderLib.header(0), bytes11(data)));
    }

    /// @notice Calls PerpsManager directly with an account appended, as the router does through ERC-2771
    function placeDirectSpoofed(IPerpsManager.PlaceOrderParams calldata p, address victim) external returns (bool ok) {
        (ok,) = PERPS_MANAGER.call(abi.encodePacked(abi.encodeCall(IPerpsManager.placeOrder, (p)), victim));
    }
}

/// @notice Pre-walk on a RISE testnet fork: how a role-14 contract places an order for a separate account
contract PrewalkTest is TestnetSetup {
    ProbeGateway gw;
    ProbeAccount acct;

    function setUp() public override {
        super.setUp();
        gw = new ProbeGateway(authDomainSeparator());
        acct = new ProbeAccount(gw);
        fundRisex(address(acct), 1_000e6);

    }

    function test_proxyHasNoRoleToday() public view {
        assertFalse(hasOrderRole(HOOKS_PROXY), "proxy 3 already holds role 14 at the fork block");
    }

    function test_withoutRoleRouterRefuses() public {
        uint88 data = ioc(ETH, false, stepsFor(ETH, 100e18), 50, false);
        vm.expectRevert();
        gw.place(address(acct), data, true);
    }

    function test_1271PermitFillsInSameTx() public {
        grantOrderRole(address(gw));
        uint88 data = ioc(ETH, false, stepsFor(ETH, 100e18), 50, false);
        gw.place(address(acct), data, true);
        console2.log("size before", gw.sizeBefore());
        console2.log("size after (same tx)", gw.sizeAfter());
        console2.log("router gas", gw.routerGas());
        assertEq(gw.sizeBefore(), 0);
        assertGt(gw.sizeAfter(), 0, "taker fill not visible in the same transaction");
        assertEq(gw.sizeAfter(), size(ETH, address(acct)));
    }

    function test_1271PermitRefusedWithoutApproval() public {
        grantOrderRole(address(gw));
        uint88 data = ioc(ETH, false, stepsFor(ETH, 100e18), 50, false);
        vm.expectRevert();
        gw.place(address(acct), data, false);
    }

    function test_noPermitTradesForTheCallerItself() public {
        grantOrderRole(address(gw));
        fundRisex(address(gw), 1_000e6);
        gw.placeForSelf(ioc(ETH, false, stepsFor(ETH, 100e18), 50, false));
        assertGt(size(ETH, address(gw)), 0);
        assertEq(size(ETH, address(acct)), 0);
    }

    /// @notice Role 14 on PerpsManager does not let a contract trade for someone else: only the router is ERC-2771
    function test_directPerpsManagerCannotSpoofAccount() public {
        grantOrderRole(address(gw));
        fundRisex(address(gw), 1_000e6);
        RisexOrderLib.Order memory o = RisexOrderLib.decode(ioc(ETH, false, stepsFor(ETH, 100e18), 50, false));
        IPerpsManager.PlaceOrderParams memory p = IPerpsManager.PlaceOrderParams({
            marketId: o.marketId,
            sizeSteps: o.sizeSteps,
            priceTicks: o.priceTicks,
            ttlUnits: 0,
            side: IPerpsManager.OrderSide.Buy,
            stpMode: IPerpsManager.STPMode.ExpireMaker,
            orderType: IPerpsManager.OrderType.Limit,
            postOnly: false,
            reduceOnly: false,
            timeInForce: IPerpsManager.TimeInForce.ImmediateOrCancel,
            headerVersion: 1,
            builderId: 0
        });
        bool ok = gw.placeDirectSpoofed(p, address(acct));
        console2.log("direct call ok", ok);
        assertEq(size(ETH, address(acct)), 0, "spoofed account got a position");
        if (ok) assertGt(size(ETH, address(gw)), 0);
    }
}
