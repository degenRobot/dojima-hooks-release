import { useEffect, useState } from 'react'
import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { encodeAbiParameters, keccak256, numberToHex, parseUnits, type Address, type Hex } from 'viem'
import { labsAddress } from '../../hooks/addresses'
import { anyHookAbi, hooksInterface, riskCapAbi, subAccountAbi } from '../../hooks/interfaces'
import { HOOKS, gateway, hookTitle, orderContext, readableRevert } from '../../hooks/rules'
import { describeLabsError, revertCall } from '../../kit/errors'
import { limitIocWord } from '../../kit/market'
import { IOC_BAND } from '../../kit/orders'
import { testnetClient } from '../../kit/onchain'
import { useVenueMarkets } from '../../market/venue'

const CAPS = [250, 500, 1000, 2000] as const
const SIZES = [0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.8, 1] as const
const MARKET = '2' // ETH

type Row = { hook: Address; ok: boolean; error?: string; detail?: string }

const usd = (n: number) => `$${n.toLocaleString('en-US', { maximumFractionDigits: 0 })}`

/** The demo account's owner, its rules in order, and its size and leverage cap as stored. */
function useDemo() {
  const account = labsAddress('hooks.demoGatewaySubAccount')
  return useQuery({
    enabled: !!account,
    queryKey: ['labs', 'how', 'demo', account],
    queryFn: async () => {
      const risk = labsAddress('hooks.riskCapHook')!
      const [owner, hooks, cap] = await Promise.all([
        testnetClient.readContract({ address: account!, abi: subAccountAbi, functionName: 'owner' }) as Promise<Address>,
        testnetClient.readContract({ address: gateway, abi: hooksInterface.abi, functionName: 'hooksOf', args: [account] }) as Promise<Address[]>,
        testnetClient.readContract({ address: risk, abi: riskCapAbi, functionName: 'caps', args: [account] }) as Promise<[bigint, number]>,
      ])
      return { account: account!, owner, hooks, leverageBps: cap[1] }
    },
    staleTime: 60_000,
    retry: 1,
  })
}

/**
 * RiskCapHook keeps `caps` in storage slot 0: one word per account, `maxOrderNotional` in the low 128 bits and
 * `maxLeverageBps` above it. Overriding that word lets an eth_call ask the deployed rule about any cap.
 */
function capOverride(account: Address, capUsd: number, leverageBps: number) {
  const slot = keccak256(encodeAbiParameters([{ type: 'address' }, { type: 'uint256' }], [account, 0n]))
  const value = numberToHex((BigInt(leverageBps) << 128n) | parseUnits(String(capUsd), 18), { size: 32 })
  return [{ address: labsAddress('hooks.riskCapHook')!, stateDiff: [{ slot: slot as Hex, value }] }]
}

/**
 * Pick a size cap and an order, and the demo account's deployed rules are asked about it: `beforeOrder` as a call
 * from the gateway, with the size cap set to your pick for this call only. Nothing is signed or sent.
 */
export function TryRule() {
  const [cap, setCap] = useState<number>(500)
  const [size, setSize] = useState<number>(0.6)
  const markets = useVenueMarkets().data
  const m = markets?.find((x) => x.market_id === MARKET)
  const mark = m ? Number(m.mark_price) : undefined
  const step = m?.config.step_price
  // The same limit the order ticket defaults to: mark plus the immediate-order band, on the market's tick.
  const limit = mark && step ? (Math.ceil((mark * (1 + IOC_BAND)) / Number(step)) * Number(step)).toFixed((step.split('.')[1] ?? '').length) : undefined
  // RiskCapHook prices the order at the higher of its limit and the mark.
  const worst = limit && mark ? size * Math.max(Number(limit), mark) : undefined
  const expectRefuse = worst !== undefined ? worst > cap : undefined
  const demo = useDemo()

  const [ask, setAsk] = useState<{ cap: number; size: number }>({ cap, size })
  useEffect(() => {
    const t = window.setTimeout(() => setAsk({ cap, size }), 350)
    return () => window.clearTimeout(t)
  }, [cap, size])

  const check = useQuery({
    enabled: !!demo.data && !!limit,
    queryKey: ['labs', 'how', 'try', ask.cap, ask.size, limit, demo.data?.account],
    queryFn: async (): Promise<{ cap: number; size: number; rows: Row[] }> => {
      const d = demo.data!
      const v = { market: MARKET, side: 'buy', size: String(ask.size), price: limit!, reduceOnly: 'no' }
      const word = await limitIocWord(v)
      if (typeof word === 'string') throw new Error(word)
      const ctx = orderContext(d.account, d.owner, word, v)
      const stateOverride = capOverride(d.account, ask.cap, d.leverageBps)
      const rows = await Promise.all(
        d.hooks.map(async (hook): Promise<Row> => {
          try {
            await testnetClient.simulateContract({
              account: gateway,
              address: hook,
              abi: anyHookAbi,
              functionName: 'beforeOrder',
              args: [ctx, '0x'],
              stateOverride,
            } as never)
            return { hook, ok: true }
          } catch (e) {
            const r = revertCall(e)
            return { hook, ok: false, error: r?.text ?? r?.name, detail: r ? undefined : describeLabsError(e) }
          }
        }),
      )
      return { cap: ask.cap, size: ask.size, rows }
    },
    retry: 1,
    staleTime: 30_000,
    // The limit follows the live mark, so the key changes every few seconds. Keep the last answer on screen while the
    // next one loads instead of dropping back to the placeholder.
    placeholderData: keepPreviousData,
  })

  // "Asking" only when the reader changed the cap or size and the answer on screen is for an older pick; a background
  // re-read at a new mark keeps showing the previous answer.
  const pending = ask.cap !== cap || ask.size !== size || (check.data !== undefined && (check.data.cap !== cap || check.data.size !== size))
  // The verdict is shown only for the current pick; while it is asked, the headline gives the expectation instead.
  const rows = pending ? undefined : check.data?.rows
  const first = rows?.find((r) => !r.ok)

  return (
    <div className="try" data-testid="try-rule">
      <div className="try-controls">
        <div className="try-field">
          <span className="try-label">Size cap on the account</span>
          <div className="segmented try-seg" role="group" aria-label="Size cap">
            {CAPS.map((c) => (
              <button key={c} type="button" aria-pressed={cap === c} className={cap === c ? 'active' : ''} onClick={() => setCap(c)}>
                {usd(c)}
              </button>
            ))}
          </div>
        </div>
        <div className="try-field">
          <label className="try-label" htmlFor="try-size">
            Order: long <b>{size} ETH</b>
            {worst !== undefined && <span> · worst case {usd(worst)}</span>}
          </label>
          <input
            id="try-size"
            className="try-range"
            type="range"
            min={0}
            max={SIZES.length - 1}
            step={1}
            value={SIZES.indexOf(size as (typeof SIZES)[number])}
            onChange={(e) => setSize(SIZES[Number(e.target.value)])}
            aria-valuetext={`${size} ETH`}
          />
          <div className="try-ticks" aria-hidden="true">
            {SIZES.map((s) => (
              <span key={s}>{s}</span>
            ))}
          </div>
        </div>
        <p className="try-note">
          Asked of the demo account’s rules as deployed on RISE testnet, with the size cap set to your pick for this one read. Nothing is signed.
        </p>
      </div>

      <div className={`try-result ${first ? 'refused' : rows ? 'allowed' : ''}`} aria-live="polite">
        <div className="try-verdict">
          <span className={`xp-tag ${first ? 'bad' : rows ? 'ok' : ''}`}>{pending ? 'Asking…' : first ? 'Refused' : rows ? 'Allowed' : 'Waiting'}</span>
          <strong>
            {first
              ? `${hookTitle(first.hook)} refuses before the order is placed`
              : rows
                ? 'Every rule allows it before the order'
                : expectRefuse === undefined
                  ? 'Reading the market…'
                  : expectRefuse
                    ? `Over the ${usd(cap)} cap: the size cap should refuse`
                    : `Under the ${usd(cap)} cap: the size cap should allow it`}
          </strong>
          {first?.error && (
            <code className="try-err" title={first.error}>
              {readableRevert(first.error)}
            </code>
          )}
        </div>
        <ol className="try-rules">
          {(rows ?? demo.data?.hooks.map((hook) => ({ hook, ok: true, pending: true })) ?? HOOKS.map((h) => ({ hook: h.address!, ok: true, pending: true }))).map(
            (r, i) => {
              const after = !!first && rows!.indexOf(first) < i
              const state = 'pending' in r || pending ? 'wait' : after ? 'skip' : r.ok ? 'ok' : 'no'
              return (
                <li key={r.hook} className={`try-rule ${state}`}>
                  <span className="try-n">{i + 1}</span>
                  <span className="try-name">{hookTitle(r.hook)}</span>
                  <span className="try-state">{state === 'wait' ? '…' : state === 'skip' ? 'not reached' : state === 'ok' ? 'allows' : 'refuses'}</span>
                </li>
              )
            },
          )}
        </ol>
        <p className="try-foot">
          {first
            ? 'Rules run in order and the first refusal stops the order. A real order would revert here, in the same transaction, and never reach RISEx.'
            : rows
              ? 'A real order would now go to RISEx, and the rules would run again on the fill: the leverage cap and the daily loss limit can still undo it then.'
              : 'Three rules, in the order the demo account registered them.'}
        </p>
        {(check.isError || demo.isError) && (
          <p className="try-foot try-error">Could not ask the chain: {describeLabsError(check.error ?? demo.error)}</p>
        )}
      </div>
    </div>
  )
}
