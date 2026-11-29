import { StatusChip } from '../kit/ui'
import { useState, type ReactNode } from 'react'
import { shortAddr } from '../lib/format'
import { useActivity } from './activity'
import { explorerAddress, explorerTestnetTx } from '../kit/onchain'
import { useProxyState } from '../kit/components'
import type { Experiment } from './status'

/** The page-title status pill: live, or what is still pending, read from the experiment's proxy. */
export function RoleChip({ e, live = 'Live', pending = 'Orders pending', href }: { e: Experiment; live?: string; pending?: string; href?: string | null }) {
  const role = useProxyState(e.proxy ?? 'hooks').data?.role
  if (!e.proxy || role === 'granted')
    return (
      <StatusChip tone="good" href={href}>
        {live}
      </StatusChip>
    )
  return (
    <StatusChip tone={role ? 'warn' : 'muted'} href={href}>
      <span data-testid={`chip-${e.key}`}>{role ? pending : 'Checking…'}</span>
    </StatusChip>
  )
}

export function ActivityFeed({
  account,
  title = 'Activity',
  limit = 12,
  mine,
}: {
  account?: string
  title?: string
  limit?: number
  /** The connected wallet: offers "Yours" (the default once connected) next to "Everyone". */
  mine?: string
}) {
  const [scope, setScope] = useState<'mine' | 'all'>('mine')
  const filter = account ?? (mine && scope === 'mine' ? mine : undefined)
  const q = useActivity({ account: filter, limit })
  return (
    <section className="card p-activity" data-testid="activity">
      <div className="card-head">
        <h2>{title}</h2>
        {mine ? (
          <div className="p-scope" role="tablist" aria-label="Whose activity">
            {(
              [
                ['mine', 'Yours'],
                ['all', 'Everyone'],
              ] as const
            ).map(([v, l]) => (
              <button key={v} role="tab" aria-selected={scope === v} className={scope === v ? 'active' : ''} onClick={() => setScope(v)}>
                {l}
              </button>
            ))}
          </div>
        ) : null}
      </div>
      {q.isError && <div className="notice notice-bad">Could not read activity: {q.error.message}</div>}
      {q.isLoading && (
        <ol className="labs-feed" aria-busy="true">
          {[0, 1, 2].map((i) => (
            <li key={i}>
              <span className="p-skel" style={{ width: 52 }} />
              <span className="p-skel" style={{ width: '60%' }} />
              <span className="p-skel" style={{ width: 70 }} />
            </li>
          ))}
        </ol>
      )}
      {q.data && !q.data.items.length && (
        <p className="labs-note">{filter && mine ? 'Nothing from your wallet in this window yet.' : 'No activity in this window.'}</p>
      )}
      <ol className="labs-feed">
        {(q.data?.items ?? []).map((i) => (
          <li key={i.id}>
            <span className={`labs-badge labs-badge-${i.kind === 'hook' ? 'good' : 'muted'}`}>{i.kind}</span>
            <span className="feed-label">
              {i.label}
            </span>
            <span className="feed-meta">
              {i.account && (
                <a className="mono" href={explorerAddress(i.account)} target="_blank" rel="noreferrer">
                  {shortAddr(i.account)}
                </a>
              )}
              <a className="mono" href={explorerTestnetTx(i.tx)} target="_blank" rel="noreferrer">
                #{i.block.toLocaleString('en-US')} ↗
              </a>
            </span>
          </li>
        ))}
      </ol>
      {q.data && <p className="labs-note">Chain logs · blocks {q.data.fromBlock.toLocaleString()}–{q.data.toBlock.toLocaleString()}</p>}
    </section>
  )
}

export function Tabs<T extends string>({ value, options, onChange }: { value: T; options: [T, string][]; onChange: (v: T) => void }) {
  return (
    <div className="segmented labs-tabs" role="tablist">
      {options.map(([v, label]) => (
        <button key={v} role="tab" aria-selected={v === value} className={v === value ? 'active' : ''} onClick={() => onChange(v)}>
          {label}
        </button>
      ))}
    </div>
  )
}

/** A step the visitor cannot take yet, shown in place with the reason read live. */
export function BlockedStep({ title, reason, children }: { title: string; reason: string; children?: ReactNode }) {
  return (
    <section className="card labs-action labs-blocked" data-testid="blocked-step">
      <div className="card-head">
        <h2>{title}</h2>
        <span className="labs-badge labs-badge-warn">Blocked</span>
      </div>
      <div className="notice notice-warn">{reason}</div>
      {children}
    </section>
  )
}

export function ExplorerLink({ a, children }: { a: string; children?: ReactNode }) {
  return (
    <a href={explorerAddress(a)} target="_blank" rel="noreferrer" className="mono">
      {children ?? shortAddr(a as `0x${string}`)} ↗
    </a>
  )
}
