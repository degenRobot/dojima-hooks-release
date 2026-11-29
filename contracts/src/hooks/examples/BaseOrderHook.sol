// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IOrderHook, IGatewayAccount} from "../IOrderHook.sol";
import {IPerpsManager} from "../../core/interfaces/IPerpsManager.sol";
import {ICollateralManager} from "../../core/interfaces/ICollateralManager.sol";
import {IRISExOracle} from "../../core/interfaces/IRISExOracle.sol";

/// @title BaseOrderHook
/// @notice Shared plumbing for the example hooks: gateway check, owner check, notional and equity reads
abstract contract BaseOrderHook is IOrderHook {
    address public immutable gateway;
    address public immutable perpsManager;
    address public immutable collateralManager;
    address public immutable oracle;

    error NotGateway();
    error NotAccountOwner();

    constructor(address gateway_, address perpsManager_) {
        gateway = gateway_;
        perpsManager = perpsManager_;
        collateralManager = IPerpsManager(perpsManager_).getCollateralManager();
        oracle = ICollateralManager(collateralManager).getRisexOracle();
    }

    modifier onlyGateway() {
        if (msg.sender != gateway) revert NotGateway();
        _;
    }

    modifier onlyAccountOwner(address account) {
        if (IGatewayAccount(account).owner() != msg.sender) revert NotAccountOwner();
        _;
    }

    function beforeOrder(OrderContext calldata, bytes calldata) external virtual onlyGateway {}

    function afterOrder(OrderContext calldata, uint56, int256, int256, bytes calldata) external virtual onlyGateway {}

    /// @notice Worst-case notional of the order in USD (18 decimals): size at the higher of its limit and mark
    function orderNotional(OrderContext calldata ctx) public view returns (uint256) {
        IPerpsManager.PerpsMarketConfig memory c = IPerpsManager(perpsManager).getMarketConfig(ctx.marketId);
        uint256 limit = uint256(ctx.priceTicks) * c.stepPrice;
        uint256 m = markPrice(ctx.marketId);
        uint256 px = limit > m ? limit : m;
        return uint256(ctx.sizeSteps) * c.stepSize * px / 1e18;
    }

    /// @notice |size| × mark, USD 18 decimals
    function positionNotional(uint16 marketId, int256 size) public view returns (uint256) {
        uint256 abs = size < 0 ? uint256(-size) : uint256(size);
        return abs * markPrice(marketId) / 1e18;
    }

    function markPrice(uint16 marketId) public view returns (uint256) {
        return IRISExOracle(oracle).getPerpsMarkPrice(marketId);
    }

    /// @notice RISEx account equity, USD 18 decimals; zero for an account RISEx has not registered yet (no deposit),
    ///         where RISEx reverts `AccountNotRegistered`
    function equity(address account) public view returns (int256) {
        try ICollateralManager(collateralManager).getAccountEquity(account) returns (int256 e) {
            return e;
        } catch {
            return 0;
        }
    }
}
