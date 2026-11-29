// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {IGatewayAccount} from "./IOrderHook.sol";
import {ICollateralManager} from "../core/interfaces/ICollateralManager.sol";

interface IHookGatewayView {
    function approvedDigest(address account) external view returns (bytes32);
    function setHooks(address[] calldata hooks) external;
}

/// @title GatewaySubAccount
/// @notice A RISEx account that trades only through one HookGateway
/// @dev RISEx accepts an order for this account in three ways, and this contract closes each one except the gateway:
///      - ECDSA permit: there is no key; the router's recovered signer is never this address.
///      - Session keys and PermitSingle budgets: this contract has no code path that registers either, and no
///        arbitrary `execute`.
///      - ERC-1271 permit: `isValidSignature` is valid only for the digest the gateway approved for this account in the
///        current transaction, which the gateway sets around its own router call and clears after.
///      Collateral: anyone may deposit for this account at CollateralManager; only the owner withdraws.
contract GatewaySubAccount is IGatewayAccount {
    using SafeERC20 for IERC20;

    address public immutable gateway;
    address public immutable collateralManager;
    address public owner;
    mapping(address => bool) public isOperator;

    event OperatorSet(address indexed operator, bool allowed);
    event OwnershipTransferred(address indexed from, address indexed to);

    error NotOwner();
    error ZeroAddress();

    modifier onlyOwner() {
        if (msg.sender != owner) revert NotOwner();
        _;
    }

    constructor(address gateway_, address collateralManager_, address owner_) {
        if (gateway_ == address(0) || collateralManager_ == address(0) || owner_ == address(0)) revert ZeroAddress();
        gateway = gateway_;
        collateralManager = collateralManager_;
        owner = owner_;
        emit OwnershipTransferred(address(0), owner_);
    }

    /// @inheritdoc IGatewayAccount
    function isTrader(address who) external view returns (bool) {
        return who == owner || isOperator[who];
    }

    /// @notice An operator may place risk-adding orders, reduce-only orders and cancels through the gateway, within
    ///         whatever the account's hooks allow. Give third parties a cap with a delegate hook.
    function setOperator(address operator, bool allowed) external onlyOwner {
        isOperator[operator] = allowed;
        emit OperatorSet(operator, allowed);
    }

    function setHooks(address[] calldata hooks) external onlyOwner {
        IHookGatewayView(gateway).setHooks(hooks);
    }

    function transferOwnership(address to) external onlyOwner {
        if (to == address(0)) revert ZeroAddress();
        emit OwnershipTransferred(owner, to);
        owner = to;
    }

    /// @notice Pulls `amount` of `token` from the caller and deposits it as this account's RISEx collateral
    function deposit(address token, uint256 amount) external {
        IERC20(token).safeTransferFrom(msg.sender, address(this), amount);
        IERC20(token).forceApprove(collateralManager, amount);
        ICollateralManager(collateralManager).deposit(address(this), token, amount);
    }

    function withdraw(address to, address token, uint256 amount) external onlyOwner {
        ICollateralManager(collateralManager).withdraw(to, token, amount);
    }

    /// @notice ERC-1271: valid only for the permit digest the gateway approved for this account, during its router call
    function isValidSignature(bytes32 hash, bytes calldata) external view returns (bytes4) {
        if (hash != bytes32(0) && IHookGatewayView(gateway).approvedDigest(address(this)) == hash) return 0x1626ba7e;
        return 0xffffffff;
    }
}
