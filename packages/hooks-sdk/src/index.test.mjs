import assert from 'node:assert/strict'
import { test } from 'node:test'
import { encodeAbiParameters, encodeEventTopics } from 'viem'
import { ABIS, decodeActivity, labsSources } from './index.mjs'

test('Hooks activity comes only from the configured gateway', () => {
  const gateway = '0x0000000000000000000000000000000000000001'
  const account = '0x0000000000000000000000000000000000000002'
  const [source] = labsSources({ chainId: 11155931, proxies: { hooks: gateway }, hooks: { deployedAtBlock: 100 } })
  assert.equal(source.address, gateway)
  assert.equal(source.fromBlock, 100n)
  const activity = decodeActivity({
    address: gateway,
    blockNumber: 101n,
    logIndex: 0,
    transactionHash: '0x01',
    data: encodeAbiParameters([{ type: 'address[]' }], [[gateway]]),
    topics: encodeEventTopics({ abi: ABIS.hooks, eventName: 'HooksSet', args: { account } }),
  }, source)
  assert.equal(activity.label, 'Hooks set (1)')
  assert.equal(activity.account, account)
})
