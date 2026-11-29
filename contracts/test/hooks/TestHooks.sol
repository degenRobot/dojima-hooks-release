// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IOrderHook} from "../../src/hooks/IOrderHook.sol";
import {HookGateway} from "../../src/hooks/HookGateway.sol";
import {RisexOrderLib} from "../../src/hooks/RisexOrderLib.sol";

contract NoopHook is IOrderHook {
    function beforeOrder(OrderContext calldata, bytes calldata) external {}
    function afterOrder(OrderContext calldata, uint56, int256, int256, bytes calldata) external {}
}

contract HookLog {
    bytes32[] public entries;

    function push(bytes32 e) external {
        entries.push(e);
    }

    function all() external view returns (bytes32[] memory) {
        return entries;
    }
}

/// @notice Records each call; optionally refuses in before or after
contract RecorderHook is IOrderHook {
    HookLog public immutable log;
    bytes32 public immutable name;
    bool public denyBefore;
    bool public denyAfter;
    bytes public lastData;
    int256 public lastBefore;
    int256 public lastAfter;

    error Denied(bytes32 name);

    constructor(HookLog l, bytes32 n) {
        log = l;
        name = n;
    }

    function set(bool b, bool a) external {
        denyBefore = b;
        denyAfter = a;
    }

    function beforeOrder(OrderContext calldata, bytes calldata data) external {
        if (denyBefore) revert Denied(name);
        log.push(keccak256(abi.encode(name, "before")));
        lastData = data;
    }

    function afterOrder(OrderContext calldata, uint56, int256 b, int256 a, bytes calldata) external {
        if (denyAfter) revert Denied(name);
        log.push(keccak256(abi.encode(name, "after")));
        lastBefore = b;
        lastAfter = a;
    }
}

contract RevertHook is IOrderHook {
    function beforeOrder(OrderContext calldata, bytes calldata) external pure {
        revert("always");
    }

    function afterOrder(OrderContext calldata, uint56, int256, int256, bytes calldata) external pure {
        revert("always");
    }
}

/// @notice Burns every unit of gas it is given
contract GasBurnHook is IOrderHook {
    function beforeOrder(OrderContext calldata, bytes calldata) external pure {
        while (true) {}
    }

    function afterOrder(OrderContext calldata, uint56, int256, int256, bytes calldata) external pure {
        while (true) {}
    }
}

/// @notice Tries to re-enter the gateway from inside a hook
contract ReentryHook is IOrderHook {
    function beforeOrder(OrderContext calldata ctx, bytes calldata) external {
        HookGateway(msg.sender).placeOrder(ctx.account, ctx.data, new bytes[](0));
    }

    function afterOrder(OrderContext calldata, uint56, int256, int256, bytes calldata) external {}
}

interface IRouterPlace {
    function placePerpsOrder(bytes calldata payload) external returns (uint56);
}

/// @notice A hook that also holds role 14 and tries to place its own order for the account during the gateway's
///         order, before and after the router call. Records whether the router accepted it.
contract HijackHook is IOrderHook {
    address immutable router;
    bytes32 immutable domain;
    address immutable auth;
    uint88 public hijackData;
    bool public beforeAccepted;
    bool public afterAccepted;

    constructor(address r, bytes32 d, address a) {
        router = r;
        domain = d;
        auth = a;
    }

    function setData(uint88 d) external {
        hijackData = d;
    }

    function _try(address account) internal returns (bool ok) {
        (uint48 anchor, uint256 used) = IAuthNonce(auth).getNonceState(account);
        uint8 bitmap;
        for (uint256 i; i < 208; ++i) {
            if ((used >> i) & 1 == 0) {
                bitmap = uint8(i);
                break;
            }
        }
        bytes memory payload = RisexOrderLib.placePayload(
            hijackData, RisexOrderLib.permit1271(account, uint32(block.timestamp), anchor, bitmap)
        );
        (ok,) = router.call(abi.encodeCall(IRouterPlace.placePerpsOrder, (payload)));
    }

    function beforeOrder(OrderContext calldata ctx, bytes calldata) external {
        beforeAccepted = _try(ctx.account);
    }

    function afterOrder(OrderContext calldata ctx, uint56, int256, int256, bytes calldata) external {
        afterAccepted = _try(ctx.account);
    }
}

interface IAuthNonce {
    function getNonceState(address account) external view returns (uint48, uint256);
}
