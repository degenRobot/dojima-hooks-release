// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Script, console2} from "forge-std/Script.sol";
import {HookGateway} from "../../src/hooks/HookGateway.sol";
import {GatewaySubAccount} from "../../src/hooks/GatewaySubAccount.sol";
import {RiskCapHook} from "../../src/hooks/examples/RiskCapHook.sol";
import {DailyLossHook} from "../../src/hooks/examples/DailyLossHook.sol";
import {DelegateCapHook} from "../../src/hooks/examples/DelegateCapHook.sol";

interface IProxyAdmin49 {
    function upgradeAndCall(address proxy, address implementation, bytes calldata data) external payable;
    function getProxyImplementation(address proxy) external view returns (address);
    function owner() external view returns (address);
}

/// @notice Experiment 3 on RISE testnet: HookGateway behind proxy 3, the three example hooks, and one demo account
/// @dev forge script script/hooks/DeployHooksTestnet.s.sol --rpc-url rise_testnet --broadcast -j 1
///      Needs PRIVATE_KEY in the environment (the deployer that owns the ProxyAdmin). Testnet only.
contract DeployHooksTestnet is Script {
    uint256 constant TESTNET = 11155931;
    address constant ROUTER = 0x980b8621b8e03c3F396E1dc34C00B14D84f2a20F;
    address constant PERPS_MANAGER = 0x6B3cb699940a1A1814c71b8260a01eaC86f26572;
    address constant COLLATERAL_MANAGER = 0x12a62F302E2083bB75D28a4087367580741ad000;
    address constant PROXY_ADMIN = 0x515a3B0B71819F7FE72B7C0FeE9A6f789000708C;
    address constant HOOKS_PROXY = 0x8Ba76afF9DDae150a18e6a95363a41e30bCd53c7;
    uint16 constant ETH = 2;
    uint16 constant BTC = 1;

    function run() external {
        require(block.chainid == TESTNET, "not RISE testnet");
        uint256 key = vm.envUint("PRIVATE_KEY");
        address deployer = vm.addr(key);
        require(IProxyAdmin49(PROXY_ADMIN).owner() == deployer, "deployer does not own the ProxyAdmin");

        vm.startBroadcast(key);
        HookGateway impl = new HookGateway(ROUTER, PERPS_MANAGER);
        IProxyAdmin49(PROXY_ADMIN).upgradeAndCall(
            HOOKS_PROXY, address(impl), abi.encodeCall(HookGateway.initialize, ())
        );
        RiskCapHook riskCap = new RiskCapHook(HOOKS_PROXY, PERPS_MANAGER);
        DailyLossHook dailyLoss = new DailyLossHook(HOOKS_PROXY, PERPS_MANAGER);
        DelegateCapHook delegateCap = new DelegateCapHook(HOOKS_PROXY, PERPS_MANAGER);
        GatewaySubAccount demo = new GatewaySubAccount(HOOKS_PROXY, COLLATERAL_MANAGER, deployer);

        address[] memory hooks = new address[](3);
        hooks[0] = address(delegateCap);
        hooks[1] = address(riskCap);
        hooks[2] = address(dailyLoss);
        demo.setHooks(hooks);
        riskCap.setCap(address(demo), 1_000e18, 30_000); // $1,000 per order, 3x on the traded market
        dailyLoss.setLimit(address(demo), 50e18); // $50 a day
        vm.stopBroadcast();

        require(IProxyAdmin49(PROXY_ADMIN).getProxyImplementation(HOOKS_PROXY) == address(impl), "upgrade missing");
        console2.log("HookGateway implementation", address(impl));
        console2.log("RiskCapHook", address(riskCap));
        console2.log("DailyLossHook", address(dailyLoss));
        console2.log("DelegateCapHook", address(delegateCap));
        console2.log("Demo GatewaySubAccount", address(demo));
    }
}
