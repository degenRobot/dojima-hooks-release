import type { ExperimentKey } from './addresses'
import type { RoleState } from '../kit/onchain'

/**
 * What works and what does not, per experiment. The overview cards, the status table and the gaps page are all
 * rendered from this one list; the role-14 dependent rows take the role state read live from the AccessManager.
 */
export type ShowcaseKey = 'hooks'


export type Experiment = {
  key: ShowcaseKey
  /** The proxy whose role 14 matters, if the order path is on chain. */
  proxy?: ExperimentKey
  number: string
  title: string
  path: string
  pitch: string
  orderPath: 'Hosted API (session key)' | 'On-chain gateway' | 'On-chain resting order'
  worksToday: string[]
  blockedByRole: string[]
  alwaysBlocked: string[]
}

export const EXPERIMENTS: Experiment[] = [
  {
    key: 'hooks',
    proxy: 'hooks',
    number: '3',
    title: 'Hooks',
    path: '/labs/hooks',
    pitch: 'An account whose every order first asks pluggable hooks (size cap, daily loss, delegate cap) for a verdict.',
    orderPath: 'On-chain gateway',
    worksToday: ['Deploy a gateway account', 'Register and configure hooks', 'Read-only pre-check of an order against the hooks'],
    blockedByRole: ['Live hooked orders'],
    alwaysBlocked: ['After-hooks do not run for resting orders that fill later'],
  },
]

export const APP_EXPERIMENTS = EXPERIMENTS

export type Works = 'yes' | 'partly' | 'no' | 'unknown'

/** Whether the experiment's order path works right now, given its proxy's live role state. */
export function worksNow(e: Experiment, role?: RoleState): Works {
  if (!e.proxy) return 'yes'
  if (!role) return 'unknown'
  if (role === 'granted') return e.alwaysBlocked.length ? 'partly' : 'yes'
  return e.worksToday.length ? 'partly' : 'no'
}

export function roleLabel(role?: RoleState): string {
  if (!role) return 'Reading role 14…'
  if (role === 'granted') return 'RISEx role 14: granted'
  if (role === 'delayed') return 'RISEx role 14: scheduled, execution delay pending'
  return 'Needs RISEx role 14: not granted'
}

/** The blocker as one line, read from the live role state where it applies. */
export function blocker(e: Experiment, role?: RoleState): string {
  if (e.proxy && role !== 'granted') return roleLabel(role)
  if (e.alwaysBlocked.length) return e.alwaysBlocked[0]
  return '—'
}

export type Gap = {
  id: string
  experiment: ShowcaseKey | 'all'
  title: string
  why: string
  /** True when the gap closes once role 14 is granted to the experiment's proxy. */
  role?: ExperimentKey
}

export const GAPS: Gap[] = [
  {
    id: 'hooked-orders',
    experiment: 'hooks',
    title: 'Hooked orders',
    why: 'The hook gateway orders for the account through the router with an ERC-1271 permit, which needs role 14. The pre-check runs today; the order does not.',
    role: 'hooks',
  },
  {
    id: 'after-hooks',
    experiment: 'hooks',
    title: 'After-hooks on resting orders',
    why: 'After-hooks run in the transaction that places the order. A resting order that fills later never triggers them, so a daily-loss hook cannot see that fill.',
  },
]
