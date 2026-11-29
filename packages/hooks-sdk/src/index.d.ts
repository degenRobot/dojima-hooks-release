import type { Abi, Address, Hex, PublicClient } from 'viem'

export declare const TESTNET_CHAIN_ID: 11155931
export declare const MAX_LOG_SPAN: bigint
export declare const LEDGER_START_BLOCK: bigint
export declare const EXPERIMENTS: readonly ['hooks']
export type Experiment = (typeof EXPERIMENTS)[number]
export declare const ABIS: Record<'hooks', Abi>

export type ActivityKind = 'hook' | 'order' | 'cancel'

export type LabsSource = {
  experiment: Experiment
  contract: 'gateway'
  address: Address
  abi: Abi
  fromBlock: bigint
}

export type Activity = {
  id: string
  experiment: Experiment
  contract: LabsSource['contract']
  event: string
  block: number
  tx: Hex
  logIndex: number
  kind: ActivityKind
  label: string
  account?: Address
  actor?: Address
}

type LogLike = { address: Address; data: Hex; topics: readonly Hex[] | [Hex, ...Hex[]] | []; blockNumber: bigint | null; transactionHash: Hex | null; logIndex: number | null }

export declare function labsSources(ledger: unknown): LabsSource[]
export declare function decodeActivity(log: LogLike, source: LabsSource): Activity | undefined
export declare function compareActivity(a: Activity, b: Activity): number
export declare function scanActivity(
  client: Pick<PublicClient, 'getLogs'>,
  sources: LabsSource[],
  fromBlock: bigint,
  toBlock: bigint,
  span?: bigint,
): Promise<Activity[]>
