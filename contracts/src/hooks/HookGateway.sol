// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Initializable} from "@openzeppelin/contracts-upgradeable/proxy/utils/Initializable.sol";
import {IOrderHook, IGatewayAccount} from "./IOrderHook.sol";
import {RisexOrderLib} from "./RisexOrderLib.sol";
import {IPerpsManager} from "../core/interfaces/IPerpsManager.sol";
import {IRISExAuthorization} from "../core/interfaces/IRISExAuthorization.sol";

interface IRisexRouterV1 {
    function placePerpsOrder(bytes calldata payload) external returns (uint56 orderId);
    function cancelPerpsOrder(bytes calldata payload) external;
    function updatePerpsLeverage(bytes calldata payload) external;
}

/// @title HookGateway
/// @notice Relays orders to RISEx for accounts that registered hooks, running the hooks around each order in the same
///         transaction. Holds RISEx's order role (AccessManager role 14), so it is the relayer: nothing else can place
///         an order for an account that only answers this gateway's permits.
/// @dev No product logic and no admin: it checks the caller with the account, runs the account's hooks, builds an
///      ERC-1271 permit whose signer is the account, approves the permit digest in transient storage for the router
///      call only, and checks a reduce-only order did not add risk. Upgrades go through the proxy's admin.
contract HookGateway is Initializable {
    using RisexOrderLib for uint88;

    uint256 public constant MAX_HOOKS = 8;
    uint256 internal constant NONCE_SLOTS = 208;

    address public immutable router;
    address public immutable perpsManager;
    address public immutable authorization;
    bytes32 public immutable authDomainSeparator;

    /// @custom:storage-location erc7201:dojima.hooks.gateway
    struct GatewayStorage {
        mapping(address account => address[] hooks) hooks;
    }

    /// @dev keccak256(abi.encode(uint256(keccak256("dojima.hooks.gateway")) - 1)) & ~bytes32(uint256(0xff))
    bytes32 private constant STORAGE = 0x88a3cdb5507def4240d71b0c614749f4f3c4de5337e0ce4d2a178ca003ee1500;

    /// @dev Transient: the digest the router may present to `account` during the current router call
    bytes32 private constant APPROVED_SLOT = keccak256("dojima.hooks.gateway.approved");
    bytes32 private constant LOCK_SLOT = keccak256("dojima.hooks.gateway.lock");

    event HooksSet(address indexed account, address[] hooks);
    event OrderRouted(
        address indexed account, address indexed caller, uint56 orderId, uint88 data, int256 sizeBefore, int256 sizeAfter
    );
    event OrderCancelled(address indexed account, address indexed caller, uint16 marketId, uint40 orderId);
    event LeverageUpdated(address indexed account, address indexed caller, uint16 marketId, uint8 leverage);

    error NotTrader(address account, address caller);
    error TooManyHooks();
    error DuplicateHook(address hook);
    error ZeroHook();
    error HookDataLength();
    error ReduceOnlyAddedRisk(int256 sizeBefore, int256 sizeAfter);
    error Reentrant();
    error NoFreeNonce();

    constructor(address router_, address perpsManager_) {
        router = router_;
        perpsManager = perpsManager_;
        authorization = IPerpsManager(perpsManager_).getRisexAuthorization();
        (, string memory name, string memory version, uint256 chainId, address verifyingContract,,) =
            IRISExAuthorization(authorization).eip712Domain();
        authDomainSeparator = keccak256(
            abi.encode(
                keccak256("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)"),
                keccak256(bytes(name)),
                keccak256(bytes(version)),
                chainId,
                verifyingContract
            )
        );
        _disableInitializers();
    }

    /// @notice Nothing to set; exists so `ProxyAdmin.upgradeAndCall` has a call to make and the version is recorded
    function initialize() external reinitializer(1) {}

    // ============ Hooks ============

    /// @notice The calling account replaces its hook list. Order matters: hooks run first to last.
    /// @dev Never calls the hooks, so a broken hook can always be removed
    function setHooks(address[] calldata list) external {
        if (list.length > MAX_HOOKS) revert TooManyHooks();
        for (uint256 i; i < list.length; ++i) {
            if (list[i] == address(0)) revert ZeroHook();
            for (uint256 j; j < i; ++j) {
                if (list[j] == list[i]) revert DuplicateHook(list[i]);
            }
        }
        _s().hooks[msg.sender] = list;
        emit HooksSet(msg.sender, list);
    }

    function hooksOf(address account) external view returns (address[] memory) {
        return _s().hooks[account];
    }

    // ============ Orders ============

    /// @notice Places `data` for `account`. Risk-adding orders run the account's hooks around the router call;
    ///         reduce-only orders skip them and must not grow the position.
    /// @param hookData Empty, or one entry per hook
    function placeOrder(address account, uint88 data, bytes[] calldata hookData)
        external
        returns (uint56 orderId)
    {
        _lock();
        _checkTrader(account);
        RisexOrderLib.Order memory o = data.decode();
        IOrderHook.OrderContext memory ctx = IOrderHook.OrderContext({
            account: account,
            caller: msg.sender,
            data: data,
            marketId: o.marketId,
            sizeSteps: o.sizeSteps,
            priceTicks: o.priceTicks,
            sell: o.sell,
            reduceOnly: o.reduceOnly
        });
        address[] memory list = o.reduceOnly ? new address[](0) : _s().hooks[account];
        if (!o.reduceOnly && hookData.length != 0 && hookData.length != list.length) revert HookDataLength();

        for (uint256 i; i < list.length; ++i) {
            IOrderHook(list[i]).beforeOrder(ctx, _data(hookData, i));
        }

        int256 sizeBefore = _size(o.marketId, account);
        orderId = _routePlace(account, data);
        int256 sizeAfter = _size(o.marketId, account);

        if (o.reduceOnly) {
            bool grew = sizeAfter > 0 ? (sizeBefore < sizeAfter) : (sizeAfter < 0 ? sizeBefore > sizeAfter : false);
            if (grew) revert ReduceOnlyAddedRisk(sizeBefore, sizeAfter);
        }

        for (uint256 i; i < list.length; ++i) {
            IOrderHook(list[i]).afterOrder(ctx, orderId, sizeBefore, sizeAfter, _data(hookData, i));
        }

        emit OrderRouted(account, msg.sender, orderId, data, sizeBefore, sizeAfter);
        _unlock();
    }

    /// @notice Cancels a resting order. No hooks: cancelling never adds risk.
    function cancelOrder(address account, uint16 marketId, uint40 orderId) external {
        _lock();
        _checkTrader(account);
        (uint48 anchor, uint8 bitmap) = _freeNonce(account);
        uint32 deadline = uint32(block.timestamp);
        _approve(
            account,
            RisexOrderLib.witnessDigest(
                authDomainSeparator,
                account,
                router,
                RisexOrderLib.cancelHash(marketId, orderId),
                anchor,
                bitmap,
                deadline
            )
        );
        IRisexRouterV1(router).cancelPerpsOrder(
            RisexOrderLib.cancelPayload(marketId, orderId, RisexOrderLib.permit1271(account, deadline, anchor, bitmap))
        );
        _approve(account, 0);
        emit OrderCancelled(account, msg.sender, marketId, orderId);
        _unlock();
    }

    /// @notice Sets RISEx leverage for a market. Owner only: it changes the account's margin, not a trade.
    function updateLeverage(address account, uint16 marketId, uint8 leverage) external {
        _lock();
        if (IGatewayAccount(account).owner() != msg.sender) revert NotTrader(account, msg.sender);
        (uint48 anchor, uint8 bitmap) = _freeNonce(account);
        uint32 deadline = uint32(block.timestamp);
        _approve(
            account,
            RisexOrderLib.witnessDigest(
                authDomainSeparator,
                account,
                router,
                RisexOrderLib.leverageHash(marketId, leverage),
                anchor,
                bitmap,
                deadline
            )
        );
        IRisexRouterV1(router).updatePerpsLeverage(
            RisexOrderLib.leveragePayload(marketId, leverage, RisexOrderLib.permit1271(account, deadline, anchor, bitmap))
        );
        _approve(account, 0);
        emit LeverageUpdated(account, msg.sender, marketId, leverage);
        _unlock();
    }

    function _routePlace(address account, uint88 data) private returns (uint56 orderId) {
        (uint48 anchor, uint8 bitmap) = _freeNonce(account);
        uint32 deadline = uint32(block.timestamp);
        _approve(
            account,
            RisexOrderLib.witnessDigest(
                authDomainSeparator, account, router, RisexOrderLib.placeHash(data), anchor, bitmap, deadline
            )
        );
        orderId = IRisexRouterV1(router).placePerpsOrder(
            RisexOrderLib.placePayload(data, RisexOrderLib.permit1271(account, deadline, anchor, bitmap))
        );
        _approve(account, 0);
    }

    /// @notice The digest `account` should accept right now; zero outside a router call made by this gateway
    function approvedDigest(address account) external view returns (bytes32 digest) {
        bytes32 slot = keccak256(abi.encode(APPROVED_SLOT, account));
        assembly {
            digest := tload(slot)
        }
    }

    // ============ Internal ============

    function _checkTrader(address account) private view {
        if (!IGatewayAccount(account).isTrader(msg.sender)) revert NotTrader(account, msg.sender);
    }

    /// @dev Keyed by account so an account can only ever accept its own permit
    function _approve(address account, bytes32 digest) private {
        bytes32 slot = keccak256(abi.encode(APPROVED_SLOT, account));
        assembly {
            tstore(slot, digest)
        }
    }

    function _lock() private {
        bytes32 slot = LOCK_SLOT;
        uint256 locked;
        assembly {
            locked := tload(slot)
        }
        if (locked != 0) revert Reentrant();
        assembly {
            tstore(slot, 1)
        }
    }

    function _unlock() private {
        bytes32 slot = LOCK_SLOT;
        assembly {
            tstore(slot, 0)
        }
    }

    function _size(uint16 marketId, address account) private view returns (int256) {
        return IPerpsManager(perpsManager).getPosition(marketId, account).size;
    }

    /// @dev Lowest free RISEx nonce of the account. Only this gateway spends the account's nonces.
    function _freeNonce(address account) private view returns (uint48 anchor, uint8 bitmap) {
        uint256 used;
        (anchor, used) = IRISExAuthorization(authorization).getNonceState(account);
        for (uint256 i; i < NONCE_SLOTS; ++i) {
            if ((used >> i) & 1 == 0) return (anchor, uint8(i));
        }
        return (anchor + 1, 0);
    }

    function _data(bytes[] calldata hookData, uint256 i) private pure returns (bytes calldata) {
        return hookData.length == 0 ? _empty() : hookData[i];
    }

    function _empty() private pure returns (bytes calldata e) {
        assembly {
            e.offset := 0
            e.length := 0
        }
    }

    function _s() private pure returns (GatewayStorage storage s) {
        bytes32 slot = STORAGE;
        assembly {
            s.slot := slot
        }
    }
}
