import { useQuery } from '@tanstack/react-query'
import { MAX_LOG_SPAN, labsSources, scanActivity, type Activity } from '@dojima/hooks-sdk'
import { testnetClient } from '../kit/onchain'
import deployment from '../../../deploy/testnet.json'

const sources = labsSources(deployment)
type LabsSource = (typeof sources)[number]
type ChainScan = { items: Activity[]; fromBlock: number; toBlock: number }
const scans = new Map<string, { at: number; scan: Promise<ChainScan> }>()

/**
 * The last 5,000 blocks of an experiment's logs (all experiments when none is named), decoded. One scan serves
 * every panel that asks within `ttl` ms, whatever account or limit it filters to, so the activity feed and the
 * book's fills do not each scan the chain every 20 s.
 */
function recentChainActivity(ttl = 15_000): Promise<ChainScan> {
  return chainScan('hooks', sources, ttl)
}

function chainScan(key: string, sources: LabsSource[], ttl: number): Promise<ChainScan> {
  const hit = scans.get(key)
  if (hit && Date.now() - hit.at < ttl) return hit.scan
  const scan = (async () => {
    const head = await testnetClient.getBlockNumber()
    const from = head - MAX_LOG_SPAN + 1n
    return { items: sources.length ? await scanActivity(testnetClient, sources, from, head) : [], fromBlock: Number(from), toBlock: Number(head) }
  })()
  scans.set(key, { at: Date.now(), scan })
  // A failed scan is not cached: the next caller tries again.
  scan.catch(() => scans.delete(key))
  return scan
}

const mine = (i: Activity, account?: string) =>
  !account || i.account?.toLowerCase() === account.toLowerCase() || i.actor?.toLowerCase() === account.toLowerCase()


export function useActivity({ account, limit = 20 }: { account?: string; limit?: number }) {
  return useQuery({
    queryKey: ['hooks', 'activity', account, limit],
    queryFn: async () => {
      const scan = await recentChainActivity()
      return { ...scan, items: scan.items.filter((item) => mine(item, account)).slice(0, limit) }
    },
    refetchInterval: 20_000,
  })
}
