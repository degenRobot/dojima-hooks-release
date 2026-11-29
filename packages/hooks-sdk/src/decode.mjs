import { decodeEventLog, getAddress, parseAbi } from 'viem'

const hooksAbi = parseAbi([
  'event HooksSet(address indexed account, address[] hooks)',
  'event OrderRouted(address indexed account, address indexed caller, uint56 orderId, uint88 data, int256 sizeBefore, int256 sizeAfter)',
  'event OrderCancelled(address indexed account, address indexed caller, uint16 marketId, uint40 orderId)',
])

export const ABIS = { hooks: hooksAbi }

function describe(name, a) {
  switch (name) {
    case 'HooksSet':
      return { kind: 'hook', label: `Hooks set (${a.hooks.length})`, account: a.account }
    case 'OrderRouted':
      return { kind: 'order', label: 'Order routed through hooks', account: a.account, actor: a.caller }
    case 'OrderCancelled':
      return { kind: 'order', label: 'Order cancelled', account: a.account, actor: a.caller }
    default:
      return undefined
  }
}

export function decodeActivity(log, source) {
  let decoded
  try {
    decoded = decodeEventLog({ abi: source.abi, data: log.data, topics: log.topics })
  } catch {
    return undefined
  }
  const d = describe(decoded.eventName, decoded.args)
  if (!d) return undefined
  return {
    id: `${log.transactionHash}:${log.logIndex}`,
    experiment: source.experiment,
    contract: source.contract,
    event: decoded.eventName,
    block: Number(log.blockNumber),
    tx: log.transactionHash,
    logIndex: Number(log.logIndex),
    ...d,
    account: d.account ? getAddress(d.account) : undefined,
    actor: d.actor ? getAddress(d.actor) : undefined,
  }
}
