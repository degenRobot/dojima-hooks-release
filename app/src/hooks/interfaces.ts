import { parseAbi, type Abi, type Hex } from 'viem'
import hookGateway from './abi/HookGateway.json'
import gatewaySubAccount from './abi/GatewaySubAccount.json'
import riskCapHook from './abi/RiskCapHook.json'
import dailyLossHook from './abi/DailyLossHook.json'
import delegateCapHook from './abi/DelegateCapHook.json'

const venueErrors = parseAbi([
  'error AccessManagedUnauthorized(address caller)',
  'error AccountNotRegistered(address account)',
])
const withVenue = (abi: unknown) => [...(abi as Abi), ...venueErrors] as Abi

export type ExperimentInterface = { abi: Abi; source: string }

export const hooksInterface: ExperimentInterface = { abi: withVenue(hookGateway.abi), source: hookGateway.source }

export const subAccountAbi = withVenue(gatewaySubAccount.abi)
export const subAccountBytecode = gatewaySubAccount.bytecode as Hex
export const riskCapAbi = riskCapHook.abi as Abi
export const dailyLossAbi = dailyLossHook.abi as Abi
export const delegateCapAbi = delegateCapHook.abi as Abi
/** StopLossHook is written and tested but not deployed on testnet; the ABI is here so its errors decode. */
export const stopLossAbi = parseAbi([
  'function stops(address account, uint16 marketId) external view returns (uint128 price, bool long)',
  'function minEquities(address account) external view returns (uint128)',
  'function setStopPrice(address account, uint16 marketId, uint128 stopPrice, bool long) external',
  'function setEquityFloor(address account, uint128 minEquity) external',
  'function setConfig(address account, uint16 marketId, uint128 stopPrice, bool long, uint128 minEquity) external',
  'function checkStop(address account, uint16 marketId) external view returns (bool triggered, uint256 mark, uint256 stopPrice, int256 size)',
  'error StopLossTriggered(uint16 marketId, uint256 markPrice, uint256 stopPrice)',
  'error EquityFloorBreached(int256 equity, uint256 minEquity)',
])
/** Every hook error, so a verdict names the hook's reason whichever hook refused. */
export const anyHookAbi = [...riskCapAbi, ...dailyLossAbi, ...delegateCapAbi, ...stopLossAbi, ...venueErrors] as Abi
