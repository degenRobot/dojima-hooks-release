import type { Address } from 'viem'
import { shortAddr } from '../lib/format'
import { labsAddress, labsAddresses } from './addresses'

export const gateway = labsAddresses.proxies.hooks

/** The example rules deployed on RISE testnet, in the order the demo account registers them. */
export const HOOKS: { key: string; name: string; title: string; address?: Address; what: string }[] = [
  {
    key: 'delegate',
    name: 'DelegateCapHook',
    title: 'Delegate limits',
    address: labsAddress('hooks.delegateCapHook'),
    what: 'Lets an operator trade for you within an expiry, a market list and a size cap.',
  },
  {
    key: 'risk',
    name: 'RiskCapHook',
    title: 'Order size and leverage cap',
    address: labsAddress('hooks.riskCapHook'),
    what: 'Refuses an order above your size cap, or one that would push leverage past your limit.',
  },
  {
    key: 'daily',
    name: 'DailyLossHook',
    title: 'Daily loss limit',
    address: labsAddress('hooks.dailyLossHook'),
    what: 'Stops new risk once the account is down a set amount on the day.',
  },
]

export const hookTitle = (a: Address) => HOOKS.find((h) => h.address?.toLowerCase() === a.toLowerCase())?.title ?? a
export const hookContractName = (a: Address) => HOOKS.find((h) => h.address?.toLowerCase() === a.toLowerCase())?.name ?? shortAddr(a)

/** The order context a hook sees, decoded from the router word the gateway would forward. */
export function orderContext(account: Address, caller: Address, word: bigint, v: Record<string, string>) {
  return {
    account,
    caller,
    data: word,
    marketId: Number(word >> 70n),
    sizeSteps: Number((word >> 38n) & 0xffffffffn),
    priceTicks: Number((word >> 14n) & 0xffffffn),
    sell: v.side === 'sell',
    reduceOnly: v.reduceOnly === 'yes',
  }
}

/** A live refusal on RISE testnet: 0.6 ETH, refused by the size cap in beforeOrder with OrderTooLarge. */
export const LIVE_REFUSAL_TX = '0xcf0c5d24143899a8cb5be1f35f6645c850e4d9ebbc5d7eecd4b9fbce2905cb18'
/** A live allowed order through all three rules (0.1 ETH) and a reduce-only close that skipped them. */
export const LIVE_ALLOWED_TX = '0xa1c4c1c3c612047acccdec4c84e9804a7e237887b22cac424c4b3b427fbe0e49'
export const LIVE_CLOSE_TX = '0xeba029c156e32533a4e78c8797172e861def4d232278420b61d9ecef35c80231'

/** 18-decimal USD amounts in a decoded revert, as dollars: OrderTooLarge(986.46, 500). Display only. */
export const readableRevert = (err: string) =>
  err.replace(/\b\d{16,}\b/g, (n) => (Number(n) / 1e18).toLocaleString('en-US', { maximumFractionDigits: 2 }))
