import { WalletButton } from '../components/Wallet'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { RisexLogo } from '../brand/partners'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { formatUnits, getAddress, isAddress, parseUnits, type Address, type Hex } from 'viem'
import { useAccount, useConnect } from 'wagmi'
import { LocalKeyAck } from '../components/LocalKeyPanel'
import { Figure } from '../explainer'
import { shortAddr } from '../lib/format'
import { TESTNET_ETH_FAUCET, hasLocalKey, localKeyAddress } from '../wallet/localKey'
import { LOCAL_KEY_CONNECTOR_ID } from '../wallet/localKeyConnector'
import { ActivityFeed, RoleChip } from '../hooks/showcase'
import { EXPERIMENTS } from '../hooks/status'
import { Empty, Panel, Positions, Rows, Skel, Ticket, focusTicket } from '../kit/ui'
import { labsAddress, labsAddresses } from '../hooks/addresses'
import { HOOKS, LIVE_REFUSAL_TX, gateway, hookContractName, hookTitle, orderContext, readableRevert } from '../hooks/rules'
import { useWalletBalances } from '../kit/balances'
import { fundingSteps, markFaucetUsed, useFunding } from '../kit/fundingSteps'
import { AddrLink, useProxyState } from '../kit/components'
import { USDC_DECIMALS, amount } from '../kit/fields'
import { describeLabsError, revertCall } from '../kit/errors'
import { anyHookAbi, dailyLossAbi, hooksInterface, riskCapAbi, subAccountAbi, subAccountBytecode } from '../hooks/interfaces'
import { approveUsdc, limitIocWord } from '../kit/market'
import { explorerTestnetTx, testnetClient } from '../kit/onchain'
import { useOrderForm } from '../kit/orders'
import { ActionCard, FieldInput, Review } from '../kit/ticket'
import { toast } from '../kit/toast'
import { risexTestnet, useVenueMarkets } from '../market/venue'
import type { LabsCall } from '../kit/wallet'
import { heroTrip } from './how/figures'
import './home.css'

const collateralManager = labsAddresses.risex.collateralManager
const usd = (v: bigint | undefined) => (v === undefined ? undefined : `$${Number(formatUnits(v, 18)).toLocaleString('en-US', { maximumFractionDigits: 2 })}`)

export type Verdict = {
  hook: Address
  ok: boolean
  reason: string
  /** The decoded error name, exactly as the chain returned it */
  solidityError?: string
  /** The decoded error with its arguments, `Name(arg, …)` */
  revert?: string
  stage?: 'beforeOrder' | 'afterOrder' | 'bypass'
}

export type VerdictBanner = {
  status: 'allowed' | 'refused' | 'bypassed' | 'error'
  hookName: string
  hookTitle: string
  solidityError?: string
  stage: 'beforeOrder' | 'afterOrder' | 'bypass'
  headline: string
  detail: string
}

/**
 * Builds the Hook Verdict Banner (`data-testid="hook-refusal-banner"`) from what the chain returned. A refusal names
 * the first rule, in the gateway's order, whose `beforeOrder` reverted, with the decoded error; nothing is guessed.
 */
export function summarizeVerdicts(verdicts: Verdict[], reduceOnly = false): VerdictBanner {
  if (reduceOnly) {
    return {
      status: 'bypassed',
      hookName: 'HookGateway',
      hookTitle: 'Reduce-only orders skip the rules',
      stage: 'bypass',
      headline: 'Reduce-only: the gateway calls no rule and sends the order to RISEx',
      detail: 'HookGateway runs no hook on a reduce-only order and checks that the position did not grow (ReduceOnlyAddedRisk). So a close works even when a rule has locked new risk.',
    }
  }
  const failed = verdicts.find((v) => !v.ok)
  if (failed) {
    const cName = hookContractName(failed.hook)
    const title = hookTitle(failed.hook)
    const stage = failed.stage ?? 'beforeOrder'
    if (!failed.solidityError) {
      return {
        status: 'error',
        hookName: cName,
        hookTitle: title,
        stage,
        headline: `Could not check ${cName}`,
        detail: `The call did not return a revert reason: ${failed.reason}`,
      }
    }
    return {
      status: 'refused',
      hookName: cName,
      hookTitle: title,
      solidityError: failed.solidityError,
      stage,
      headline: `Refused by ${cName} in ${stage}: ${failed.revert ?? failed.solidityError}`,
      detail: `${failed.reason} A real order would revert in the same transaction and never reach RISEx.`,
    }
  }
  return {
    status: 'allowed',
    hookName: 'HookGateway',
    hookTitle: 'All registered hooks',
    stage: 'beforeOrder',
    headline: `Allowed: the pre-order check (beforeOrder) passed for all ${verdicts.length} ${verdicts.length === 1 ? 'rule' : 'rules'}`,
    detail: 'Only beforeOrder was checked. afterOrder runs after a real fill, so a real order can still be undone then, for example by the leverage cap or the daily loss limit.',
  }
}

const BANNER_LABEL: Record<VerdictBanner['status'], string> = {
  refused: 'Refused',
  error: 'Check failed',
  bypassed: 'Rules skipped',
  allowed: 'Allowed before the order',
}

/**
 * The "Loss today" row. `lossToday` is signed: below zero the account is up on the day, and the deployed
 * DailyLossHook counts a deposit as a gain, so print no loss rather than a negative one.
 */
export function lossTodayLine(lossToday: bigint, limit?: bigint) {
  const of = limit ? ` of ${usd(limit)}` : ''
  return lossToday >= 0n ? `${usd(lossToday)}${of}` : `${usd(0n)}${of} · up ${usd(-lossToday)} today, deposits included`
}

export function computeHookGauges(p: {
  lossToday?: bigint
  dailyLimit?: bigint
  capOrder?: bigint
  capLeverageBps?: number
  equity?: bigint
  openNotional?: number
}) {
  const rawLoss = p.lossToday !== undefined ? Number(formatUnits(p.lossToday, 18)) : 0
  const dailyLossUsd = Math.max(0, rawLoss)
  const dailyLimitUsd = p.dailyLimit ? Number(formatUnits(p.dailyLimit, 18)) : 0
  const dailyRemainingUsd = dailyLimitUsd > 0 ? Math.max(0, dailyLimitUsd - dailyLossUsd) : undefined
  const dailyPct = dailyLimitUsd > 0 ? Math.min(100, Math.max(0, (dailyLossUsd / dailyLimitUsd) * 100)) : 0
  const dailyLocked = dailyLimitUsd > 0 && dailyLossUsd >= dailyLimitUsd
  const maxOrderUsd = p.capOrder ? Number(formatUnits(p.capOrder, 18)) : 0
  const maxLeverage = p.capLeverageBps ? p.capLeverageBps / 10_000 : 0
  const eqUsd = p.equity ? Number(formatUnits(p.equity, 18)) : 0
  const currentLeverage = eqUsd > 0 && p.openNotional ? p.openNotional / eqUsd : 0
  const leveragePct = maxLeverage > 0 ? Math.min(100, Math.max(0, (currentLeverage / maxLeverage) * 100)) : 0
  return {
    dailyLossUsd,
    dailyLimitUsd,
    dailyRemainingUsd,
    dailyPct,
    dailyLocked,
    maxOrderUsd,
    maxLeverage,
    currentLeverage,
    leveragePct,
  }
}

const STORE = (owner: Address) => `labs:hooks:account:${owner.toLowerCase()}`
function remembered(owner?: Address): Address | undefined {
  if (!owner) return undefined
  try {
    const v = localStorage.getItem(STORE(owner))
    return v && isAddress(v) ? getAddress(v) : undefined
  } catch {
    return undefined
  }
}
function remember(owner: Address, account: Address) {
  try {
    localStorage.setItem(STORE(owner), account)
  } catch {
    // Storage blocked: the account still works for this visit.
  }
}

/** The gateway account's owner, rules in order, each example rule's settings, and its RISEx positions. */
function useHookAccount(account?: Address) {
  return useQuery({
    enabled: !!account,
    queryKey: ['labs', 'hooks', 'account', account],
    queryFn: async () => {
      const risk = labsAddress('hooks.riskCapHook')!,
        daily = labsAddress('hooks.dailyLossHook')!
      const [owner, hooks, cap, lossToday, limit, equity, venue] = await Promise.all([
        testnetClient.readContract({ address: account!, abi: subAccountAbi, functionName: 'owner' }) as Promise<Address>,
        testnetClient.readContract({ address: gateway, abi: hooksInterface.abi, functionName: 'hooksOf', args: [account] }) as Promise<Address[]>,
        testnetClient.readContract({ address: risk, abi: riskCapAbi, functionName: 'caps', args: [account] }) as Promise<[bigint, number]>,
        testnetClient.readContract({ address: daily, abi: dailyLossAbi, functionName: 'lossToday', args: [account] }) as Promise<bigint>,
        (testnetClient.readContract({ address: daily, abi: dailyLossAbi, functionName: 'days_', args: [account] }) as Promise<[bigint, bigint, bigint]>).then((d) => d[0]).catch(() => undefined),
        testnetClient.readContract({ address: risk, abi: riskCapAbi, functionName: 'equity', args: [account] }) as Promise<bigint>,
        risexTestnet.portfolio(account!).catch(() => undefined),
      ])
      const positions = (venue?.positions ?? []).filter((p) => Number(p.size) !== 0)
      const notional = positions.reduce((s, p) => s + Math.abs(Number(p.size)) * Number(p.mark_price), 0)
      return { owner, hooks, cap, lossToday, limit, equity, positions, notional }
    },
    refetchInterval: 30_000,
  })
}

type OrderPreset = { market: string; side: 'buy' | 'sell'; size: string; reduceOnly: 'yes' | 'no' }
const ALLOWED: OrderPreset = { market: '2', side: 'buy', size: '0.1', reduceOnly: 'no' }
const OVERSIZED: OrderPreset = { market: '2', side: 'buy', size: '0.6', reduceOnly: 'no' }

/**
 * The smallest ETH order, in 0.1 steps, whose worst-case value (size at mark plus the 0.3% immediate-order band)
 * is over `capUsd`: what the size cap refuses at today's price. 0.6 ETH when the cap or the price is unknown.
 */
export function oversizedOrder(capUsd: number | undefined, mark: number | undefined): OrderPreset {
  if (!capUsd || !mark) return OVERSIZED
  const worst = (size: number) => size * mark * 1.003
  let size = Math.max(0.1, Math.ceil((capUsd / (mark * 1.003)) * 10) / 10)
  if (worst(size) <= capUsd) size += 0.1
  return { ...OVERSIZED, size: size.toFixed(1) }
}
const CLOSE: OrderPreset = { market: '2', side: 'sell', size: '0.1', reduceOnly: 'yes' }

/**
 * Asks each registered rule for its verdict on an order, as the gateway would: `beforeOrder(ctx, "")` as an
 * eth_call from the gateway's address. Nothing is signed or sent. `auto` runs one check as soon as it can.
 */
function CheckPane({
  account,
  hooks,
  caller,
  isDemo,
  auto,
  oversized = OVERSIZED,
}: {
  account?: Address
  hooks: Address[]
  caller?: Address
  isDemo: boolean
  auto?: OrderPreset
  oversized?: OrderPreset
}) {
  const form = useOrderForm({ size: '0.1', ...(auto ?? {}) })
  const [out, setOut] = useState<Verdict[] | string>()
  const [busy, setBusy] = useState(false)
  const [lastReduceOnly, setLastReduceOnly] = useState(false)
  const problem =
    form.fields.map((f) => (f.kind === 'amount' && !f.optional && !form.values[f.name] ? `Enter ${f.label.toLowerCase()}` : undefined)).find(Boolean) ??
    form.checkSize(form.values)

  async function ask(overrideValues?: Record<string, string>) {
    if (!account || !caller) return
    const activeValues = overrideValues ?? form.values
    if (overrideValues) form.setValues(overrideValues)
    setBusy(true)
    setOut(undefined)
    const isReduce = activeValues.reduceOnly === 'yes'
    setLastReduceOnly(isReduce)
    try {
      const m = form.market
      const mark = form.mark
      const buy = activeValues.side !== 'sell'
      const autoPrice =
        mark !== undefined && m
          ? (
              (buy ? Math.ceil((mark * 1.003) / Number(m.config.step_price)) : Math.floor((mark * 0.997) / Number(m.config.step_price))) *
              Number(m.config.step_price)
            ).toFixed((m.config.step_price.split('.')[1] ?? '').length)
          : ''
      const resolved = { ...activeValues, price: activeValues.price?.trim() || autoPrice || form.resolved.price }
      const word = await limitIocWord(resolved)
      if (typeof word === 'string') return setOut(word)
      const ctx = orderContext(account, caller, word, activeValues)
      if (!hooks.length) return setOut('No rules on this account: the gateway would send this order without asking anyone.')
      if (isReduce) {
        setOut(
          hooks.map((hook): Verdict => ({
            hook,
            ok: true,
            reason: 'skipped (reduce-only orders bypass all hooks so you can always close)',
            stage: 'bypass',
          })),
        )
        return
      }
      const results = await Promise.all(
        hooks.map(async (hook): Promise<Verdict> => {
          try {
            await testnetClient.simulateContract({ account: gateway, address: hook, abi: anyHookAbi, functionName: 'beforeOrder', args: [ctx, '0x'] } as never)
            return { hook, ok: true, reason: 'allows', stage: 'beforeOrder' }
          } catch (e) {
            const r = revertCall(e)
            return { hook, ok: false, reason: describeLabsError(e), solidityError: r?.name, revert: r?.text, stage: 'beforeOrder' }
          }
        }),
      )
      setOut(results)
    } catch (e) {
      setOut(describeLabsError(e))
    } finally {
      setBusy(false)
    }
  }

  // A step in the guided flow can open this pane with an order to check: run it once the market price is in.
  const autoRan = useRef(false)
  useEffect(() => {
    if (!auto || autoRan.current || !account || !caller || form.mark === undefined) return
    autoRan.current = true
    void ask({ ...form.values, ...auto, price: '' })
  }, [auto, account, caller, form.mark])

  const banner = Array.isArray(out) ? summarizeVerdicts(out, lastReduceOnly) : undefined
  const scenario = (v: OrderPreset) => void ask({ ...form.values, ...v, price: '' })

  return (
    <div className="labs-action p-action" data-testid="hook-check">
      <p className="p-action-desc">Ask the account’s rules about an order without sending it. Nothing is signed.</p>
      <div className="hook-scenarios" data-testid="hook-scenarios">
        <span className="hook-scenarios-label">Try</span>
        <div className="hook-scenario-pills">
          <button type="button" className="p-btn-sm" data-testid="scenario-allowed" disabled={!account || !caller || busy} onClick={() => scenario(ALLOWED)}>
            0.1 ETH
          </button>
          <button type="button" className="p-btn-sm" data-testid="scenario-size-breach" disabled={!account || !caller || busy} onClick={() => scenario(oversized)}>
            {oversized.size} ETH
          </button>
          <button type="button" className="p-btn-sm" data-testid="scenario-loss-breach" disabled={!account || !caller || busy} onClick={() => scenario(ALLOWED)}>
            Daily loss
          </button>
          <button type="button" className="p-btn-sm" data-testid="scenario-reduce-only" disabled={!account || !caller || busy} onClick={() => scenario(CLOSE)}>
            Reduce-only
          </button>
        </div>
        <p className="fine" data-testid="scenario-loss-note">
          “Daily loss” asks the daily loss rule for real. It refuses only once the account is down its limit today, so on the demo account it usually allows.
        </p>
        {isDemo && <p className="fine">Checked as the demo account’s owner, because only the owner can trade it.</p>}
      </div>
      {form.fields.map((f) => (
        <FieldInput key={f.name} f={f} value={form.values[f.name]} onChange={(x) => form.setValues({ ...form.values, [f.name]: x })} />
      ))}
      {!problem && <Review lines={form.review()} />}
      <div className="labs-buttons">
        <button className="btn btn-primary" disabled={!account || !caller || busy || !!problem} onClick={() => void ask()}>
          {busy && <span className="p-spin" aria-hidden="true" />}
          {!account ? 'Pick an account first' : !caller ? 'No wallet connected' : busy ? 'Asking…' : problem ?? 'Check with the rules'}
        </button>
      </div>
      {typeof out === 'string' && <div className="notice notice-info">{out}</div>}
      {banner && (
        <div className={`hook-verdict-banner ${banner.status}`} data-testid="hook-refusal-banner" role="status">
          <div className="hook-verdict-head">
            <span className={`labs-badge labs-badge-${banner.status === 'refused' || banner.status === 'error' ? 'bad' : 'good'}`}>{BANNER_LABEL[banner.status]}</span>
            <span className="mono hook-verdict-stage">
              {banner.hookName} · {banner.stage}
              {banner.solidityError ? ` · ${banner.solidityError}` : ''}
            </span>
          </div>
          <strong title={banner.headline}>{readableRevert(banner.headline)}</strong>
          <p>{banner.detail}</p>
          {banner.status === 'refused' && banner.hookName === 'RiskCapHook' && banner.solidityError === 'OrderTooLarge' && (
            <p className="hook-verdict-proof">
              The same refusal sent on RISE testnet (0.6 ETH, refused by RiskCapHook with OrderTooLarge):{' '}
              <a href={explorerTestnetTx(LIVE_REFUSAL_TX)} target="_blank" rel="noreferrer">
                tx {LIVE_REFUSAL_TX.slice(0, 10)}… ↗
              </a>
            </p>
          )}
        </div>
      )}
      {Array.isArray(out) && (
        <ul className="labs-verdicts" data-testid="verdicts">
          {out.map((r) => (
            <li key={r.hook} className={r.ok ? 'ok' : 'no'}>
              <strong>{hookTitle(r.hook)}</strong> {r.ok ? 'allows' : 'refuses'}
              {!r.ok && (
                <span>
                  {r.revert && <code className="mono">{readableRevert(r.revert)}</code>} {r.reason}
                </span>
              )}
              {r.ok && r.stage === 'bypass' && <span>{r.reason}</span>}
            </li>
          ))}
          <li className={out.every((r) => r.ok) ? 'ok' : 'no'}>
            <strong>Overall</strong>{' '}
            {out.every((r) => r.ok) ? 'beforeOrder passed; the gateway would send it to RISEx, then run afterOrder on the fill' : 'the gateway would revert before RISEx'}
          </li>
        </ul>
      )}
    </div>
  )
}

function HookOrder({
  account,
  hooks,
  granted,
  blocked,
  equity,
  notional,
  prefill,
  oversized = OVERSIZED,
}: {
  account?: Address
  hooks: Address[]
  granted: boolean
  blocked?: string
  equity?: number
  notional?: number
  prefill?: OrderPreset
  oversized?: OrderPreset
}) {
  const form = useOrderForm(prefill ?? {})
  const close = form.values.reduceOnly === 'yes'
  return (
    <ActionCard
      title={close ? 'Close position' : 'Place order'}
      testid="hook-order"
      description="Every rule sees the order before it is placed and again after it fills, in one transaction. A refusal undoes it. Reduce-only orders skip the rules."
      submit={close ? 'Place reduce-only order' : form.values.side === 'sell' ? `Short ${form.coin}` : `Long ${form.coin}`}
      fields={form.fields}
      values={form.values}
      onValues={form.setValues}
      check={form.check}
      review={() => form.review({ equity, notional })}
      needsRole
      roleGranted={granted}
      blocked={blocked}
      build={async () => {
        const word = await limitIocWord(form.resolved)
        if (typeof word === 'string') return word
        return [
          {
            label: close ? 'Close through hook gateway' : 'Order through hook gateway',
            address: gateway,
            abi: [...hooksInterface.abi, ...anyHookAbi],
            functionName: 'placeOrder',
            args: [account, word, hooks.map((): Hex => '0x')],
          },
        ]
      }}
    >
      <div className="hook-scenarios">
        <span className="hook-scenarios-label">Fill in</span>
        <div className="hook-scenario-pills">
          <button type="button" className="p-btn-sm" onClick={() => form.setValues({ ...form.values, ...ALLOWED, price: '' })}>
            0.1 ETH, within cap
          </button>
          <button type="button" className="p-btn-sm" onClick={() => form.setValues({ ...form.values, ...oversized, price: '' })}>
            {oversized.size} ETH, over cap
          </button>
          <button type="button" className="p-btn-sm" onClick={() => form.setValues({ ...form.values, ...CLOSE, price: '' })}>
            Reduce-only close
          </button>
        </div>
      </div>
    </ActionCard>
  )
}

type StepId = 'account' | 'fund' | 'rule' | 'order' | 'close'
const STEPS: { id: StepId; label: string }[] = [
  { id: 'account', label: 'Account' },
  { id: 'fund', label: 'Fund' },
  { id: 'rule', label: 'Rule' },
  { id: 'order', label: 'Order' },
  { id: 'close', label: 'Close' },
]

/** One step of the guided flow: a title, a sentence or two, and its actions. */
function Step({ n, title, children, actions, status }: { n: number; title: string; children: ReactNode; actions?: ReactNode; status?: ReactNode }) {
  return (
    <div className="hk-step" data-step={n}>
      <p className="hk-step-k">
        Step {n} of {STEPS.length}
      </p>
      <h3 className="hk-step-t">{title}</h3>
      <div className="hk-step-p">{children}</div>
      {status && <div className="hk-step-status">{status}</div>}
      {actions && <div className="hk-step-actions">{actions}</div>}
    </div>
  )
}

export function HooksLab() {
  const { address, connector } = useAccount()
  const { connect, connectors } = useConnect()
  const qc = useQueryClient()
  const role = useProxyState('hooks').data
  const bal = useWalletBalances().data
  const [account, setAccount] = useState<Address | undefined>()
  const [typed, setTyped] = useState('')
  const [tab, setTab] = useState('check')
  const [prefill, setPrefill] = useState<{ order: OrderPreset; n: number }>()
  const [autoCheck, setAutoCheck] = useState<{ order: OrderPreset; n: number }>()
  const [limitValues, setLimitValues] = useState<Record<string, string>>({ cap: '', lev: '', loss: '' })
  const [fundValues, setFundValues] = useState<Record<string, string>>({ amount: '' })
  const funding = useFunding()
  const fundPlan = funding.plan(fundValues.amount ?? '')
  const fundSource = funding.source(fundPlan, 'Deposit')
  const [showLocalKeyAck, setShowLocalKeyAck] = useState(false)
  const [claimingFaucet, setClaimingFaucet] = useState(false)
  const [picked, setPicked] = useState<StepId>()
  const flowRef = useRef<HTMLElement>(null)

  useEffect(() => setAccount(remembered(address)), [address])
  const acct = useHookAccount(account)
  const a = acct.data
  const isOwner = !!a && !!address && a.owner.toLowerCase() === address.toLowerCase()
  const needAccount = !account ? 'Create or pick an account first' : undefined
  const needOwner = needAccount ?? (a && !isOwner ? 'Only the account owner can do this' : undefined)
  const sub = (label: string, functionName: string, args: readonly unknown[]): LabsCall => ({ label, address: account!, abi: subAccountAbi, functionName, args })
  const active = (h: (typeof HOOKS)[number]) => !!a && !!h.address && a.hooks.some((x) => x.toLowerCase() === h.address!.toLowerCase())
  const equity = a ? Number(formatUnits(a.equity, 18)) : undefined

  const localConnector = connectors.find((c) => c.id === LOCAL_KEY_CONNECTOR_ID)
  const usingLocalKey = connector?.id === LOCAL_KEY_CONNECTOR_ID
  const demoAccount = labsAddress('hooks.demoGatewaySubAccount')
  const isDemo = !!account && !!demoAccount && account.toLowerCase() === demoAccount.toLowerCase()

  const gauges = a
    ? computeHookGauges({
        lossToday: a.lossToday,
        dailyLimit: a.limit,
        capOrder: a.cap[0],
        capLeverageBps: a.cap[1],
        equity: a.equity,
        openNotional: a.notional,
      })
    : undefined

  // Where the visitor is: the first step not yet done. They can open any step themselves.
  const done: Record<StepId, boolean> = {
    account: !!account && !!a,
    fund: !!a && a.equity > 0n,
    rule: !!a && a.hooks.length > 0 && (a.cap[0] > 0n || (a.limit ?? 0n) > 0n),
    order: !!a && a.positions.length > 0,
    close: false,
  }
  const next = STEPS.find((s) => !done[s.id])?.id ?? 'close'
  const current = picked ?? next
  const idx = STEPS.findIndex((s) => s.id === current)
  const firstPosition = a?.positions[0]
  const ethMark = Number(useVenueMarkets().data?.find((m) => m.market_id === '2')?.mark_price) || undefined
  const capUsd = a?.cap[0] ? Number(formatUnits(a.cap[0], 18)) : undefined
  const oversized = oversizedOrder(capUsd, ethMark)
  const capText = capUsd ? `$${capUsd.toLocaleString('en-US')} cap` : 'cap'

  function handleUseLocalKey() {
    if (!localConnector) return
    if (hasLocalKey() && localKeyAddress()) connect({ connector: localConnector })
    // No key yet: show the warning first. LocalKeyAck creates the key only when the visitor acknowledges it.
    else setShowLocalKeyAck(true)
  }

  async function handleClaimUsdc() {
    if (!address || claimingFaucet) return
    setClaimingFaucet(true)
    const note = toast.push({ tone: 'pending', title: 'Claim test USDC', body: 'Requesting 1,000 test USDC from RISEx faucet…' })
    try {
      await risexTestnet.faucet(address)
      markFaucetUsed(address)
      toast.update(note, { tone: 'good', title: 'Claimed 1,000 test USDC', body: 'Credited to your RISEx balance. Fund moves it into the account.' })
      void qc.invalidateQueries({ queryKey: ['labs'] })
    } catch (e) {
      toast.update(note, { tone: 'bad', title: 'Faucet request failed', body: describeLabsError(e) })
    } finally {
      setClaimingFaucet(false)
    }
  }

  function pickDemo() {
    setAccount(demoAccount)
    setTyped('')
  }
  function applyLimitsPreset(cap: string, lev: string, loss: string) {
    setLimitValues({ cap, lev, loss })
    focusTicket(setTab, 'limits')
  }
  function checkOrder(order: OrderPreset) {
    setAutoCheck((p) => ({ order, n: (p?.n ?? 0) + 1 }))
    focusTicket(setTab, 'check')
  }
  function openOrder(order: OrderPreset) {
    setPrefill((p) => ({ order, n: (p?.n ?? 0) + 1 }))
    focusTicket(setTab, 'order')
  }
  function closeFirst() {
    if (firstPosition) {
      const long = Number(firstPosition.size) > 0
      openOrder({ market: firstPosition.market_id, side: long ? 'sell' : 'buy', size: String(Math.abs(Number(firstPosition.size))), reduceOnly: 'yes' })
    } else openOrder(CLOSE)
  }
  const tryIt = () => flowRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })

  const demoNote = isDemo ? (
    <p className="hk-note">You are looking at the demo account. You can check orders against its rules, but only its owner can trade it: create your own account to send orders.</p>
  ) : null

  const steps: Record<StepId, ReactNode> = {
    account: (
      <Step
        n={1}
        title="Pick an account"
        status={
          account ? (
            <span className="hk-ok">
              Using {shortAddr(account)}
              {isDemo ? ', the demo account' : isOwner ? ', yours' : ''}
            </span>
          ) : address ? (
            <span>
              Connected as {shortAddr(address)}
              {usingLocalKey ? ' with a browser key' : ''}.
            </span>
          ) : undefined
        }
        actions={
          <>
            <WalletButton anyChain />
            {!address && localConnector && (
              <>
                <button type="button" className="btn btn-primary" data-testid="hook-use-local-key" onClick={handleUseLocalKey}>
                  Use a browser key
                </button>
                <button type="button" className="btn btn-ghost" onClick={() => setShowLocalKeyAck((x) => !x)}>
                  {showLocalKeyAck ? 'Hide key options' : 'Import a key'}
                </button>
              </>
            )}
            {address && (!account || isDemo) && (
              <button type="button" className="btn btn-primary" onClick={() => focusTicket(setTab, 'setup')}>
                Create my account
              </button>
            )}
            {!isDemo && (
              <button type="button" className="btn btn-ghost" data-testid="hook-use-demo" onClick={pickDemo}>
                Use the demo account
              </button>
            )}
            {address && bal?.eth === 0n && (
              <a className="btn btn-quiet" href={TESTNET_ETH_FAUCET} target="_blank" rel="noreferrer">
                Get testnet ETH for gas ↗
              </a>
            )}
          </>
        }
      >
        <p>
          A hooked account is a contract you own that trades only through the hook gateway. A browser key makes one in a click, with no extension. Or look around
          with the demo account first.
        </p>
        {showLocalKeyAck && !address && (
          <div className="hook-lk-inline">
            <LocalKeyAck
              onBack={() => setShowLocalKeyAck(false)}
              onReady={() => {
                setShowLocalKeyAck(false)
                if (localConnector) connect({ connector: localConnector })
              }}
            />
          </div>
        )}
      </Step>
    ),
    fund: (
      <Step
        n={2}
        title="Fund it"
        status={a ? <span className={a.equity > 0n ? 'hk-ok' : undefined}>Margin on RISEx: {a.equity === 0n ? 'none yet' : usd(a.equity)}</span> : undefined}
        actions={
          isDemo ? undefined : (
            <>
              <button type="button" className="btn btn-primary" disabled={!account} onClick={() => focusTicket(setTab, 'fund')}>
                Fund the account
              </button>
              {address && (
                <button type="button" className="btn btn-ghost" data-testid="hook-claim-usdc" disabled={claimingFaucet} onClick={() => void handleClaimUsdc()}>
                  {claimingFaucet ? 'Claiming…' : 'Claim 1,000 test USDC'}
                </button>
              )}
            </>
          )
        }
      >
        <p>Margin lives on RISEx. Fund takes test USDC from your wallet, your RISEx balance or the faucet, in that order, and deposits it in one go.</p>
        {demoNote}
      </Step>
    ),
    rule: (
      <Step
        n={3}
        title="Set a rule"
        status={
          a ? (
            <span className={done.rule ? 'hk-ok' : undefined}>
              {a.hooks.length} {a.hooks.length === 1 ? 'rule' : 'rules'} on
              {a.cap[0] ? ` · ${usd(a.cap[0])} per order · ${a.cap[1] / 10_000}× leverage` : ''}
              {a.limit ? ` · ${usd(a.limit)} a day` : ''}
            </span>
          ) : undefined
        }
        actions={
          isDemo ? undefined : (
            <>
              <button type="button" className="btn btn-primary" data-testid="preset-tight-limits" onClick={() => applyLimitsPreset('500', '3', '0.25')}>
                Tight: $500 · 3× · $0.25 a day
              </button>
              <button type="button" className="btn btn-ghost" data-testid="preset-demo-limits" onClick={() => applyLimitsPreset('1000', '3', '50')}>
                Standard: $1,000 · 3× · $50 a day
              </button>
              <button type="button" className="btn btn-quiet" onClick={() => focusTicket(setTab, 'setup')}>
                Choose which rules run
              </button>
            </>
          )
        }
      >
        <p>Start from a preset: a size cap per order, a leverage cap after each fill, and a daily loss limit. A tight daily limit makes the rule easy to trip.</p>
        {demoNote}
      </Step>
    ),
    order: (
      <Step
        n={4}
        title="Place an order"
        actions={
          <>
            <button type="button" className="btn btn-primary" disabled={!account} onClick={() => checkOrder(oversized)}>
              Check {oversized.size} ETH: over the {capText}
            </button>
            <button type="button" className="btn btn-ghost" disabled={!account} onClick={() => checkOrder(ALLOWED)}>
              Check 0.1 ETH
            </button>
            {!isDemo && (
              <button type="button" className="btn btn-quiet" disabled={!account} onClick={() => openOrder(ALLOWED)}>
                Send 0.1 ETH for real
              </button>
            )}
          </>
        }
      >
        <p>
          Check an order against your rules first: nothing is signed. Then send it for real; if a rule refuses, before the order or after the fill, the whole
          transaction reverts.
        </p>
      </Step>
    ),
    close: (
      <Step
        n={5}
        title="Close it, reduce-only"
        status={firstPosition ? <span>Open: {firstPosition.market_name.split('/')[0]}-PERP {Number(firstPosition.size) > 0 ? 'long' : 'short'} {Math.abs(Number(firstPosition.size))}</span> : undefined}
        actions={
          <>
            {!isDemo && (
              <button type="button" className="btn btn-primary" disabled={!account} onClick={closeFirst}>
                {firstPosition ? 'Close my position' : 'Open a reduce-only order'}
              </button>
            )}
            <button type="button" className="btn btn-ghost" disabled={!account} onClick={() => checkOrder(CLOSE)}>
              Check a reduce-only close
            </button>
          </>
        }
      >
        <p>Reduce-only orders skip every rule, so a close always works, even when a rule has locked new risk. The gateway only checks the position did not grow.</p>
      </Step>
    ),
  }

  return (
    <>
      <section className="hk-hero" aria-labelledby="hk-title">
        <div className="hk-hero-copy">
          <p className="eyebrow hk-eyebrow">
            <span>Dojima Labs · testnet</span>
            <span className="hk-on">
              on <RisexLogo height={12} />
            </span>
            <RoleChip e={EXPERIMENTS.find((x) => x.key === 'hooks')!} live="Live" pending="Checks live" />
          </p>
          <h1 id="hk-title">Rules your account runs on every order</h1>
          <p className="lede">
            Like Uniswap v4 hooks, for a trading account: your rules check each order before it is placed and after it fills, and any refusal undoes the trade.
          </p>
          <div className="hk-hero-actions">
            <button type="button" className="btn btn-primary btn-lg" onClick={tryIt}>
              Try it
            </button>
            <a className="btn btn-ghost btn-lg" href="#/labs/how">
              How it works
            </a>
          </div>
        </div>
        <div className="hk-hero-art xp">
          <Figure wide={heroTrip()} />
        </div>
      </section>

      <section ref={flowRef} className="hk-flow" data-testid="hook-walkthrough" aria-label="Try Hooks in five steps">
        <ol className="hk-steps" aria-label="Steps">
          {STEPS.map((s, i) => (
            <li key={s.id}>
              <button
                type="button"
                className={`hk-pill ${done[s.id] ? 'done' : ''} ${s.id === current ? 'on' : ''}`}
                aria-current={s.id === current ? 'step' : undefined}
                onClick={() => setPicked(s.id)}
              >
                <span className="hk-pill-n">{done[s.id] ? '✓' : i + 1}</span>
                <span className="hk-pill-l">{s.label}</span>
              </button>
            </li>
          ))}
        </ol>
        <div className="hk-panel" key={current}>
          {steps[current]}
        </div>
        <div className="hk-nav">
          <button type="button" className="btn btn-quiet" disabled={idx === 0} onClick={() => setPicked(STEPS[idx - 1].id)}>
            ← Back
          </button>
          {picked && picked !== next && (
            <button type="button" className="btn btn-quiet" onClick={() => setPicked(undefined)}>
              Go to where I am
            </button>
          )}
          <button type="button" className="btn btn-quiet" disabled={idx === STEPS.length - 1} onClick={() => setPicked(STEPS[idx + 1].id)}>
            Next →
          </button>
        </div>
      </section>

      <div className="p-grid hk-desk">
        <div className="p-main">
          <Panel
            title="Account"
            testid="hook-account"
            right={
              isDemo ? undefined : (
                <button className="p-link" onClick={pickDemo}>
                  View the demo account
                </button>
              )
            }
          >
            <div className="p-inline">
              <label className="labs-field">
                <span>Account address</span>
                <input value={typed || account || ''} placeholder="0x… (yours is remembered after you create it)" onChange={(e) => setTyped(e.target.value)} />
              </label>
              <button
                className="btn btn-ghost"
                disabled={!isAddress(typed.trim())}
                onClick={() => {
                  const next = getAddress(typed.trim())
                  setAccount(next)
                  setTyped('')
                  if (address) remember(address, next)
                }}
              >
                Use
              </button>
            </div>
            {acct.isError && <div className="notice notice-bad">Not a hooked account: {describeLabsError(acct.error)}</div>}
            {!account && (
              <Empty title="No account selected">
                Create one from the ticket (
                <button className="p-link" onClick={() => focusTicket(setTab, 'setup')}>
                  Set up
                </button>
                ), or view the demo account to try the checks.
              </Empty>
            )}
            {account && acct.isLoading && (
              <Rows
                rows={[
                  ['Account', <Skel />],
                  ['Owner', <Skel />],
                  ['Margin on RISEx', <Skel />],
                ]}
              />
            )}
            {a && (
              <>
                <Rows
                  rows={[
                    ['Account', <AddrLink a={account} />],
                    [
                      'Owner',
                      <>
                        {<AddrLink a={a.owner} />} {isOwner ? '(you)' : ''}
                      </>,
                    ],
                    ['Margin on RISEx', a.equity === 0n ? 'Not funded yet' : usd(a.equity)],
                    ['Loss today', lossTodayLine(a.lossToday, a.limit)],
                  ]}
                />
                {gauges && (
                  <div className="hook-gauges" data-testid="hook-gauges">
                    <div className="hook-meter">
                      <div className="hook-meter-head">
                        <span>Daily loss budget</span>
                        <strong>{gauges.dailyLimitUsd > 0 ? `$${gauges.dailyLossUsd.toFixed(2)} / $${gauges.dailyLimitUsd.toFixed(2)}` : 'No daily limit set'}</strong>
                      </div>
                      <div className="hook-meter-track" aria-hidden="true">
                        <div
                          className={`hook-meter-fill ${gauges.dailyLocked ? 'bad' : gauges.dailyPct > 70 ? 'warn' : 'ok'}`}
                          style={{ width: `${gauges.dailyLimitUsd > 0 ? Math.max(4, gauges.dailyPct) : 0}%` }}
                        />
                      </div>
                      <div className="hook-meter-foot">
                        <span>{gauges.dailyRemainingUsd !== undefined ? `$${gauges.dailyRemainingUsd.toFixed(2)} left today` : 'Set one in Limits'}</span>
                        <span className={`labs-badge labs-badge-${gauges.dailyLocked ? 'bad' : 'good'}`}>
                          {gauges.dailyLocked ? 'Locked until 00:00 UTC' : 'Open for new risk'}
                        </span>
                      </div>
                    </div>

                    <div className="hook-meter">
                      <div className="hook-meter-head">
                        <span>Order and leverage cap</span>
                        <strong>
                          {gauges.maxOrderUsd > 0 ? `$${gauges.maxOrderUsd.toLocaleString('en-US')} per order` : 'No order cap'} ·{' '}
                          {gauges.maxLeverage > 0 ? `${gauges.maxLeverage}× leverage` : 'no leverage cap'}
                        </strong>
                      </div>
                      <div className="hook-meter-track" aria-hidden="true">
                        <div
                          className={`hook-meter-fill ${gauges.leveragePct >= 100 ? 'bad' : gauges.leveragePct > 75 ? 'warn' : 'ok'}`}
                          style={{ width: `${gauges.maxLeverage > 0 ? Math.max(4, gauges.leveragePct) : 0}%` }}
                        />
                      </div>
                      <div className="hook-meter-foot">
                        <span>
                          Open: ${a.notional.toFixed(2)}, {gauges.currentLeverage.toFixed(2)}× of equity
                        </span>
                        <span className="labs-badge labs-badge-muted">before and after</span>
                      </div>
                    </div>
                  </div>
                )}
                {isOwner && (
                  <div className="p-actions-row">
                    <button className="p-btn-sm accent" onClick={() => focusTicket(setTab, 'fund')}>
                      Fund
                    </button>
                    <button className="p-btn-sm" onClick={() => focusTicket(setTab, 'limits')}>
                      Edit limits
                    </button>
                    <button className="p-btn-sm" onClick={() => focusTicket(setTab, 'setup')}>
                      Change rules
                    </button>
                  </div>
                )}
              </>
            )}
          </Panel>
          <Panel title="Positions" testid="hook-positions">
            <Positions
              empty={account ? 'No open positions on RISEx.' : 'Positions appear here once the account trades.'}
              rows={(a?.positions ?? []).map((p) => {
                const long = Number(p.size) > 0
                const coin = p.market_name.split('/')[0]
                return {
                  key: p.market_id,
                  market: `${coin}-PERP`,
                  long,
                  size: `${Math.abs(Number(p.size))} ${coin}`,
                  entry: Number(p.avg_entry_price).toLocaleString('en-US', { maximumFractionDigits: 2 }),
                  mark: Number(p.mark_price).toLocaleString('en-US', { maximumFractionDigits: 2 }),
                  pnl: Number(p.unrealized_pnl),
                  action: isOwner ? (
                    <button
                      className="p-btn-sm"
                      onClick={() => openOrder({ market: p.market_id, side: long ? 'sell' : 'buy', size: String(Math.abs(Number(p.size))), reduceOnly: 'yes' })}
                    >
                      Close
                    </button>
                  ) : undefined,
                }
              })}
            />
          </Panel>
          <Panel title="Rules" right={a ? <span className="labs-badge labs-badge-muted">{a.hooks.length} on</span> : undefined}>
            <div className="p-rules">
              {HOOKS.map((h) => (
                <div key={h.key} className={active(h) ? 'on' : ''}>
                  <span className="p-rule-dot" />
                  <div>
                    <strong>{h.title}</strong>
                    <span>{h.what}</span>
                    {h.key === 'risk' && a?.cap[0] ? <em>{`${usd(a.cap[0])} per order · ${a.cap[1] / 10_000}× leverage`}</em> : null}
                    {h.key === 'daily' && a?.limit ? <em>{`${usd(a.limit)} a day`}</em> : null}
                  </div>
                  <span className="p-rule-state">{active(h) ? 'On' : 'Off'}</span>
                </div>
              ))}
            </div>
            <p className="hk-limits-link">
              What rules cannot do yet, and why: <a href="#/labs/how/limits">How it works</a>
            </p>
          </Panel>
          <ActivityFeed title="Activity" mine={address} />
        </div>
        <Ticket
          active={tab}
          onActive={setTab}
          tabs={[
            {
              id: 'check',
              label: 'Check',
              content: (
                <CheckPane
                  key={autoCheck ? `auto-${autoCheck.n}` : 'check'}
                  account={account}
                  hooks={a?.hooks ?? []}
                  caller={isDemo ? a?.owner : (address ?? a?.owner)}
                  isDemo={isDemo}
                  auto={autoCheck?.order}
                  oversized={oversized}
                />
              ),
            },
            {
              id: 'order',
              label: 'Trade',
              content: (
                <HookOrder
                  key={prefill ? `prefill-${prefill.n}` : 'new'}
                  account={account}
                  hooks={a?.hooks ?? []}
                  granted={role?.role === 'granted'}
                  blocked={needOwner ?? (a && a.equity === 0n ? 'Fund the account first' : undefined)}
                  equity={equity}
                  notional={a?.notional}
                  prefill={prefill?.order}
                  oversized={oversized}
                />
              ),
            },
            {
              id: 'setup',
              label: 'Set up',
              content: (
                <>
                  <ActionCard
                    title="Create an account"
                    heading
                    testid="hook-create"
                    description="Deploys an account you own that can only trade through the hook gateway."
                    fields={[]}
                    submit="Create account"
                    onDeployed={(next) => {
                      setAccount(next)
                      if (address) remember(address, next)
                    }}
                    build={() => {
                      if (!collateralManager) return 'addresses.testnet.json has no risex.collateralManager.'
                      return [{ label: 'Create account', deploy: { abi: subAccountAbi, bytecode: subAccountBytecode, args: [gateway, collateralManager, address] } }]
                    }}
                  />
                  <ActionCard
                    key={a?.hooks.join(',') ?? 'none'}
                    title="Choose rules"
                    heading
                    testid="hook-rules"
                    description="Rules run in this order; the first refusal stops the order."
                    submit="Save rules"
                    fields={HOOKS.map((h) => ({ name: h.key, label: h.title, kind: 'toggle', initial: a?.hooks.length ? (active(h) ? 'yes' : 'no') : h.key === 'delegate' ? 'no' : 'yes' }))}
                    review={(v) => {
                      const on = HOOKS.filter((h) => v[h.key] === 'yes')
                      return [['Rules after saving', on.length ? on.map((h) => h.title).join(', ') : 'None: orders go straight to RISEx']]
                    }}
                    blocked={needOwner}
                    build={(v) => [sub('Save rules', 'setHooks', [HOOKS.filter((h) => v[h.key] === 'yes' && h.address).map((h) => h.address)])]}
                  />
                </>
              ),
            },
            {
              id: 'limits',
              label: 'Limits',
              content: (
                <ActionCard
                  title="Set limits"
                  testid="hook-limits"
                  description="The largest order and leverage you allow, and the most you can lose in a day. Leave a box empty to keep its value."
                  submit="Save limits"
                  values={limitValues}
                  onValues={setLimitValues}
                  fields={[
                    { name: 'cap', label: 'Max order size', kind: 'amount', token: 'USD', decimals: 18, optional: true, placeholder: a?.cap[0] ? Number(formatUnits(a.cap[0], 18)).toString() : '1000' },
                    { name: 'lev', label: 'Max leverage', kind: 'amount', token: '×', decimals: 4, optional: true, placeholder: a?.cap[1] ? String(a.cap[1] / 10_000) : '3' },
                    { name: 'loss', label: 'Max daily loss', kind: 'amount', token: 'USD', decimals: 18, optional: true, placeholder: a?.limit ? Number(formatUnits(a.limit, 18)).toString() : '50' },
                  ]}
                  check={(v) => (!v.cap.trim() && !v.lev.trim() && !v.loss.trim() ? 'Fill at least one box' : undefined)}
                  blocked={needOwner}
                  build={(v) => {
                    const steps: LabsCall[] = []
                    if (v.cap.trim() || v.lev.trim()) {
                      if (!a && !(v.cap.trim() && v.lev.trim())) return 'Account still loading. Try again in a moment.'
                      const cap = v.cap.trim() ? parseUnits(v.cap.trim(), 18) : (a?.cap[0] ?? 0n)
                      const lev = v.lev.trim() ? Math.round(Number(v.lev) * 10_000) : (a?.cap[1] ?? 0)
                      steps.push({ label: 'Save size and leverage cap', address: labsAddress('hooks.riskCapHook')!, abi: riskCapAbi, functionName: 'setCap', args: [account, cap, lev] })
                    }
                    if (v.loss.trim()) steps.push({ label: 'Save daily loss limit', address: labsAddress('hooks.dailyLossHook')!, abi: dailyLossAbi, functionName: 'setLimit', args: [account, parseUnits(v.loss.trim(), 18)] })
                    return steps.length ? steps : 'Fill at least one box.'
                  }}
                >
                  <div className="hook-scenarios">
                    <span className="hook-scenarios-label">Presets</span>
                    <div className="hook-scenario-pills">
                      <button type="button" className="p-btn-sm" onClick={() => setLimitValues({ cap: '500', lev: '3', loss: '0.25' })}>
                        Tight: $500 · 3× · $0.25 a day
                      </button>
                      <button type="button" className="p-btn-sm" onClick={() => setLimitValues({ cap: '1000', lev: '3', loss: '50' })}>
                        Standard: $1,000 · 3× · $50 a day
                      </button>
                    </div>
                  </div>
                </ActionCard>
              ),
            },
            {
              id: 'fund',
              label: 'Fund',
              content: (
                <ActionCard
                  title="Fund the account"
                  testid="hook-fund"
                  description="Deposit USDC as the account’s RISEx margin: from your wallet first, then your RISEx balance (where the faucet credits it), then the faucet."
                  submit={fundSource.verb}
                  values={fundValues}
                  onValues={setFundValues}
                  fields={[{ name: 'amount', label: 'Amount', kind: 'amount', token: 'USDC', decimals: 6, placeholder: '50', hint: funding.hint }]}
                  blocked={needAccount}
                  check={() => (typeof fundPlan === 'string' ? fundPlan : undefined)}
                  review={(v) =>
                    Number(v.amount) > 0 && equity !== undefined
                      ? [...fundSource.review, ['Margin after', `${(equity + Number(v.amount)).toLocaleString('en-US', { maximumFractionDigits: 2 })} USDC`]]
                      : null
                  }
                  build={(v) => {
                    const amt = amount(v.amount, USDC_DECIMALS, 'Amount')
                    if (typeof amt === 'string') return amt
                    const plan = funding.plan(v.amount)
                    if (typeof plan === 'string') return plan
                    if (!plan) return 'Reading your balances…'
                    return [...fundingSteps(plan, address!), approveUsdc(address!, account!, amt, 'the account'), sub('Deposit', 'deposit', [labsAddresses.risex.usdc, amt])]
                  }}
                />
              ),
            },
          ]}
        />
      </div>
    </>
  )
}
