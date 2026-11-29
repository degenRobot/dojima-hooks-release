// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IPerpsManager} from "../../src/core/interfaces/IPerpsManager.sol";
import {ICollateralManager} from "../../src/core/interfaces/ICollateralManager.sol";
import {IRISExOracle} from "../../src/core/interfaces/IRISExOracle.sol";
import {RisexOrderLib} from "../../src/hooks/RisexOrderLib.sol";

interface IRouterV1 {
    function placePerpsOrder(bytes calldata payload) external returns (uint56);
    function cancelPerpsOrder(bytes calldata payload) external;
}

interface IAccessManagerView {
    function hasRole(uint64 roleId, address account) external view returns (bool, uint32);
    function canCall(address caller, address target, bytes4 selector) external view returns (bool, uint32);
}

/// @notice Fork of RISE testnet (chain 11155931) with helpers to grant RISEx's order role and to rest a maker order
/// @dev Run with `forge test --match-path 'test/hooks/*' -j 1`. Pin with TESTNET_FORK_BLOCK.
contract TestnetSetup is Test {
    uint256 constant DEFAULT_TESTNET_BLOCK = 59_313_000;

    address constant ROUTER = 0x980b8621b8e03c3F396E1dc34C00B14D84f2a20F;
    address constant PERPS_MANAGER = 0x6B3cb699940a1A1814c71b8260a01eaC86f26572;
    address constant COLLATERAL_MANAGER = 0x12a62F302E2083bB75D28a4087367580741ad000;
    address constant AUTH = 0x6DA86F486b5E6536358F5b122dBe184522CA0eE3;
    address constant ACCESS_MANAGER = 0x1C9909EF68aC870ddb788dcE6955C4AC77A77a4C;
    address constant ORACLE = 0xb588f71d964a8cDBFA0B4c2A918ccb659a6EF2eA;
    address constant USDC = 0x8c49BaEeC2Ea2356598Ef33eA5dd52267643E677;
    address constant HOOKS_PROXY = 0x8Ba76afF9DDae150a18e6a95363a41e30bCd53c7;

    uint64 constant ORDER_ROLE = 14;
    uint16 constant BTC = 1;
    uint16 constant ETH = 2;

    /// @dev OpenZeppelin AccessManagerUpgradeable ERC-7201 base; `_roles` is the second field
    bytes32 constant AM_STORAGE = 0x40c6c8c28789853c7efd823ab20824bbd71718a8a5915e855f6f288c9a26ad00;

    function setUp() public virtual {
        vm.createSelectFork("rise_testnet", vm.envOr("TESTNET_FORK_BLOCK", DEFAULT_TESTNET_BLOCK));
        vm.label(ROUTER, "Router");
        vm.label(PERPS_MANAGER, "PerpsManager");
        vm.label(AUTH, "Authorization");
        vm.label(ACCESS_MANAGER, "AccessManager");
    }

    /// @notice Grants role 14 by writing the member's `since` into AccessManager storage. The testnet admin is not
    ///         discoverable (log queries are capped at 5,000 blocks and pruned), so this stands in for its grantRole.
    function grantOrderRole(address who) internal {
        bytes32 roles = bytes32(uint256(AM_STORAGE) + 1);
        bytes32 roleSlot = keccak256(abi.encode(uint256(ORDER_ROLE), roles));
        bytes32 memberSlot = keccak256(abi.encode(who, roleSlot));
        vm.store(ACCESS_MANAGER, memberSlot, bytes32(uint256(1)));
        (bool has,) = IAccessManagerView(ACCESS_MANAGER).hasRole(ORDER_ROLE, who);
        require(has, "role write failed");
    }

    function hasOrderRole(address who) internal view returns (bool has) {
        (has,) = IAccessManagerView(ACCESS_MANAGER).hasRole(ORDER_ROLE, who);
    }

    function fundRisex(address account, uint256 amount) internal {
        deal(USDC, address(this), amount);
        IERC20(USDC).approve(COLLATERAL_MANAGER, amount);
        ICollateralManager(COLLATERAL_MANAGER).deposit(account, USDC, amount);
    }

    function mark(uint16 market) internal view returns (uint256) {
        return IRISExOracle(ORACLE).getPerpsMarkPrice(market);
    }

    function cfg(uint16 market) internal view returns (IPerpsManager.PerpsMarketConfig memory) {
        return IPerpsManager(PERPS_MANAGER).getMarketConfig(market);
    }

    function ticks(uint16 market, uint256 price) internal view returns (uint24) {
        return uint24(price / cfg(market).stepPrice);
    }

    function size(uint16 market, address account) internal view returns (int256) {
        return IPerpsManager(PERPS_MANAGER).getPosition(market, account).size;
    }

    /// @notice Steps for about `usd` (18 decimals) of notional at mark
    function stepsFor(uint16 market, uint256 usd) internal view returns (uint32) {
        uint256 s = usd * 1e18 / mark(market) / cfg(market).stepSize;
        uint32 min = cfg(market).minOrderStep;
        return s < min ? min : uint32(s);
    }

    /// @notice IOC limit order `bps` through mark
    function ioc(uint16 market, bool sell, uint32 steps, uint256 bps, bool reduceOnly)
        internal
        view
        returns (uint88)
    {
        uint256 m = mark(market);
        uint256 px = sell ? m * (10_000 - bps) / 10_000 : m * (10_000 + bps) / 10_000;
        return RisexOrderLib.encode(
            RisexOrderLib.Order({
                marketId: market,
                sizeSteps: steps,
                priceTicks: ticks(market, px),
                sell: sell,
                reduceOnly: reduceOnly,
                postOnly: false,
                orderType: 1,
                timeInForce: 3
            })
        );
    }

    /// @notice Post-only GTC limit order at `price`
    function restingLimit(uint16 market, bool sell, uint32 steps, uint256 price) internal view returns (uint88) {
        return RisexOrderLib.encode(
            RisexOrderLib.Order({
                marketId: market,
                sizeSteps: steps,
                priceTicks: ticks(market, price),
                sell: sell,
                reduceOnly: false,
                postOnly: true,
                orderType: 1,
                timeInForce: 0
            })
        );
    }

    /// @notice A role-14 EOA rests a post-only order for itself (no permit: the router uses msg.sender as account)
    function restMaker(address maker, uint16 market, bool sell, uint32 steps, uint256 price) internal {
        bytes memory payload = abi.encodePacked(RisexOrderLib.header(0), bytes11(restingLimit(market, sell, steps, price)));
        vm.prank(maker);
        IRouterV1(ROUTER).placePerpsOrder(payload);
    }

    /// @notice A funded maker with role 14, resting asks and bids 100 bp either side of mark in BTC and ETH
    function seedBook(uint256 usdPerSide) internal returns (address maker) {
        maker = makeAddr("maker");
        grantOrderRole(maker);
        fundRisex(maker, 1_000_000e6);
        uint16[2] memory markets = [BTC, ETH];
        for (uint256 i; i < 2; ++i) {
            uint256 m = mark(markets[i]);
            uint32 steps = stepsFor(markets[i], usdPerSide);
            restMaker(maker, markets[i], true, steps, m * 10_100 / 10_000);
            restMaker(maker, markets[i], false, steps, m * 9_900 / 10_000);
        }
    }

    function authDomainSeparator() internal pure returns (bytes32) {
        return keccak256(
            abi.encode(
                keccak256("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)"),
                keccak256("RISEx"),
                keccak256("1"),
                uint256(11155931),
                AUTH
            )
        );
    }
}
