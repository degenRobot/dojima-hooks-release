import { useState, type ReactNode } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import type { Address, EIP1193Provider } from 'viem'
import { useAccount } from 'wagmi'
import { OrderType, Side, StpMode, TimeInForce, priceToTicks, sizeToSteps, type TypedSigner } from '@dojima/risex'
import { shortAddr } from '../lib/format'
import { describeLabsError } from '../kit/errors'
import { explorerTestnetTx } from '../kit/onchain'
import { useBrowserKey } from '../hooks/sessionKeys'
import { ExplorerLink, Tabs } from '../hooks/showcase'
import { FieldInput, Review } from '../kit/ticket'
import { toast } from '../kit/toast'
import { PageHead, Panel, Rows, Skel, StatusChip, WalletHint } from '../kit/ui'
import { price, risexTestnet, useVenueMarkets } from '../market/venue'
import { testnetWallet } from '../kit/wallet'

type Log = { id: number; tone: 'good' | 'bad' | 'info'; text: string; tx?: string; testid?: string }

/** The connected wallet as an EIP-712 signer on RISE testnet (it switches the wallet's chain first). */
function useWalletSigner(): TypedSigner | undefined {
  const { address, connector } = useAccount()
  if (!address || !connector) return undefined
  return {
    address,
    signTypedData: async (d) => {
      const w = await testnetWallet((await connector.getProvider()) as EIP1193Provider, address)
      return w.signTypedData(d as never)
    },
  }
}

/** One step of the guided flow: number or tick, title, one line, and its controls while it is the current step. */
function Step({ n, title, sub, state, children, testid }: { n: number; title: string; sub: ReactNode; state: 'done' | 'now' | 'next'; children?: ReactNode; testid?: string }) {
  return (
    <li className={`g-step g-${state}`} data-testid={testid} aria-current={state === 'now' ? 'step' : undefined}>
      <span className="g-dot" aria-hidden="true">
        {state === 'done' ? '✓' : n}
      </span>
      <div className="g-body">
        <h3>{title}</h3>
        <p>{sub}</p>
        {children && <div className="g-controls">{children}</div>}
      </div>
    </li>
  )
}

export function Playground() {
  const [mode, setMode] = useState<'burner' | 'wallet'>('burner')
  const burner = useBrowserKey('playground:wallet')
  const walletSigner = useWalletSigner()
  const owner: TypedSigner | undefined = mode === 'burner' ? burner.signer : walletSigner
  const account = owner?.address as Address | undefined
  const key = useBrowserKey(account ? `playground:key:${account}` : undefined)
  const qc = useQueryClient()
  const markets = useVenueMarkets().data
  const [log, setLog] = useState<Log[]>([])
  const [busy, setBusy] = useState<string>()
  const [order, setOrder] = useState<Record<string, string>>({ market: '1', offset: '3' })

  const add = (l: Omit<Log, 'id'>) => setLog((x) => [{ ...l, id: Date.now() + Math.random() }, ...x].slice(0, 12))
  async function step(name: string, fn: () => Promise<string | undefined>) {
    setBusy(name)
    const t = toast.push({ tone: 'pending', title: name, body: 'Working…' })
    try {
      const tx = await fn()
      toast.update(t, { tone: 'good', title: `${name}: done`, body: undefined, hash: tx && /^0x[0-9a-fA-F]{64}$/.test(tx) ? tx : undefined })
    } catch (e) {
      const why = describeLabsError(e)
      add({ tone: 'bad', text: `${name}: ${why}` })
      toast.update(t, { tone: 'bad', title: `${name}: failed`, body: why })
    } finally {
      setBusy(undefined)
      setTimeout(() => void qc.invalidateQueries({ queryKey: ['venue', 'playground'] }), 1_500)
    }
  }

  const portfolio = useQuery({
    enabled: !!account,
    queryKey: ['venue', 'playground', 'portfolio', account],
    queryFn: async () => {
      try {
        return await risexTestnet.portfolio(account!)
      } catch {
        return null
      }
    },
    refetchInterval: 5_000,
  })
  const orders = useQuery({
    enabled: !!account,
    queryKey: ['venue', 'playground', 'orders', account],
    queryFn: () => risexTestnet.openOrders(account!).catch(() => []),
    refetchInterval: 5_000,
  })
  const keyStatus = useQuery({
    enabled: !!account && !!key.account,
    queryKey: ['venue', 'playground', 'key', account, key.account?.address],
    queryFn: () => risexTestnet.sessionKeyStatus(account!, key.account!.address),
    refetchInterval: 8_000,
  })
  const active = keyStatus.data?.status_description === 'Active'
  const balance = portfolio.data ? Number(portfolio.data.summary.usdc_balance) : undefined
  const funded = (balance ?? 0) > 0
  const placed = log.some((l) => l.testid === 'pg-place-ok') || (orders.data?.length ?? 0) > 0
  const states = [!!account, funded, active, placed]
  const now = states.findIndex((s) => !s)
  const stateOf = (i: number): 'done' | 'now' | 'next' => (states[i] ? 'done' : i === now ? 'now' : 'next')

  const m = markets?.find((x) => x.market_id === order.market)
  const pct = Number(order.offset)
  const px = m && pct > 0 ? Number(m.mark_price) * (1 - pct / 100) : undefined
  const orderProblem = !(pct > 0 && pct < 5) ? 'Below mark: between 0 and 5%' : undefined
  const marketName = (id: unknown) => (String(id) === '1' ? 'BTC' : String(id) === '2' ? 'ETH' : `Market ${id}`)
  const cfg = (id: unknown) => markets?.find((x) => x.market_id === String(id))?.config

  return (
    <>
      <PageHead
        title="API playground"
        sub="Trade through the hosted RISEx API in four steps: an account, test funds, a trading key, an order. No gas, no extension needed."
        chip={<StatusChip tone="good">Live</StatusChip>}
        right={
          <Tabs
            value={mode}
            options={[
              ['burner', 'Throwaway wallet'],
              ['wallet', 'My wallet'],
            ]}
            onChange={setMode}
          />
        }
      />
      <div className="p-grid g-grid">
        <ol className="g-steps" aria-label="Steps">
          <Step
            n={1}
            title="Account"
            state={stateOf(0)}
            sub={
              mode === 'burner'
                ? burner.account
                  ? 'A throwaway wallet made in this tab. Reloading the tab forgets it.'
                  : 'Make a throwaway wallet in this tab. It holds test funds only and is gone when you close the tab.'
                : walletSigner
                  ? 'Your connected wallet. Registering a key asks it to sign one message on RISE testnet.'
                  : 'Connect a wallet from the top bar to use it here instead of a throwaway one.'
            }
          >
            {mode === 'burner' ? (
              !burner.account ? (
                <button className="btn btn-primary" onClick={() => burner.create(false)} data-testid="pg-create-wallet">
                  Create throwaway wallet
                </button>
              ) : (
                <div className="g-chip" data-testid="pg-wallet">
                  <ExplorerLink a={burner.account.address}>{burner.account.address}</ExplorerLink>
                </div>
              )
            ) : walletSigner ? (
              <div className="g-chip mono">{walletSigner.address}</div>
            ) : (
              <WalletHint what="use it here" />
            )}
          </Step>
          <Step n={2} title="Test funds" state={stateOf(1)} sub="1,000 test USDC from the RISEx faucet, once per wallet. It also opens the account on RISEx.">
            {states[0] && (
              <button
                className="btn btn-primary"
                disabled={!account || !!busy}
                data-testid="pg-faucet"
                onClick={() =>
                  void step('Claim test USDC', async () => {
                    await risexTestnet.faucet(account!)
                    add({ tone: 'good', text: 'Faucet: 1,000 USDC credited', testid: 'pg-faucet-ok' })
                    return undefined
                  })
                }
              >
                {busy === 'Claim test USDC' ? 'Asking…' : funded ? 'Claim again' : 'Claim 1,000 USDC'}
              </button>
            )}
          </Step>
          <Step
            n={3}
            title="Trading key"
            state={stateOf(2)}
            sub="A key made in this tab signs orders for the account, so no wallet pop-up per order. It expires in 24 hours."
          >
            {states[0] && (
              <>
                <div className="g-row">
                  <span className={`labs-badge labs-badge-${active ? 'good' : 'muted'}`} data-testid="pg-key-status">
                    {keyStatus.data?.status_description ?? (key.account ? 'Checking' : 'No key')}
                  </span>
                  {key.account && <span className="mono g-muted">{shortAddr(key.account.address)}</span>}
                </div>
                {!active && (
                  <button
                    className="btn btn-primary"
                    disabled={!owner || !!busy}
                    data-testid="pg-register"
                    onClick={() =>
                      void step('Register key', async () => {
                        const k = key.signer ?? key.create(false)
                        const r = await risexTestnet.registerSigner(owner!, k)
                        const tx = String(r.transaction_hash ?? '')
                        add({ tone: 'good', text: `Key registered, expires ${new Date(r.expiration * 1000).toLocaleString()}`, tx, testid: 'pg-register-ok' })
                        return tx
                      })
                    }
                  >
                    {busy === 'Register key' ? 'Signing…' : key.account ? 'Register this key' : 'Create and register a key'}
                  </button>
                )}
              </>
            )}
          </Step>
          <Step n={4} title="Place an order" state={stateOf(3)} sub="A buy at the smallest size, below mark, so it rests on the book instead of filling. Cancel it on the right.">
            {(states[2] || placed) && (
              <>
                <FieldInput f={{ name: 'market', label: 'Market', kind: 'market' }} value={order.market} onChange={(v) => setOrder({ ...order, market: v })} />
                <FieldInput
                  f={{ name: 'offset', label: 'Below mark', kind: 'amount', token: '%', decimals: 2, hint: m ? `Mark ${price(m.mark_price)}` : undefined }}
                  value={order.offset}
                  onChange={(v) => setOrder({ ...order, offset: v })}
                />
                {!orderProblem && m && px && (
                  <Review
                    lines={[
                      ['Order', `Buy ${m.config.min_order_size} ${marketName(order.market)}, rests on the book`],
                      ['Price', `${price(px)} USDC`],
                      ['Value', `≈ ${price(px * Number(m.config.min_order_size))} USDC`],
                    ]}
                  />
                )}
                <button
                  className="btn btn-primary"
                  disabled={!account || !key.signer || !!busy || !!orderProblem}
                  data-testid="pg-place"
                  onClick={() =>
                    void step('Place order', async () => {
                      const mk = (await risexTestnet.markets()).find((x) => x.market_id === order.market)!
                      const p = (Number(mk.mark_price) * (1 - pct / 100)).toFixed(6)
                      const res = await risexTestnet.placeOrder(account!, key.signer!, {
                        marketId: Number(order.market),
                        sizeSteps: sizeToSteps(mk.config.min_order_size, mk.config),
                        priceTicks: priceToTicks(p, mk.config),
                        side: Side.Buy,
                        postOnly: true,
                        reduceOnly: false,
                        stpMode: StpMode.ExpireMaker,
                        orderType: OrderType.Limit,
                        timeInForce: TimeInForce.GTC,
                      })
                      const tx = String(res.tx_hash ?? res.transaction_hash ?? '')
                      add({ tone: 'good', text: `Placed ${mk.config.min_order_size} ${mk.display_name} buy at ${price(p)}: order ${res.order_id}`, tx, testid: 'pg-place-ok' })
                      return tx
                    })
                  }
                >
                  {busy === 'Place order' ? 'Signing…' : orderProblem ?? 'Place resting order'}
                </button>
              </>
            )}
          </Step>
        </ol>

        <div className="p-main">
          <Panel title="RISEx account">
            <Rows
              rows={[
                ['USDC balance', <span data-testid="pg-balance">{!account ? '—' : portfolio.isLoading ? <Skel /> : portfolio.data ? portfolio.data.summary.usdc_balance : 'Not opened yet'}</span>],
                ['Free collateral', !account ? '—' : portfolio.data?.summary.free_collateral ?? '—'],
              ]}
            />
          </Panel>
          <Panel title="Open orders" testid="pg-orders" right={<span className="labs-badge labs-badge-muted">{orders.data?.length ?? 0}</span>}>
            {!orders.data?.length ? (
              <p className="p-none">No resting orders.</p>
            ) : (
              <div className="p-table-wrap">
                <table className="p-table">
                  <thead>
                    <tr>
                      <th>Market</th>
                      <th>Size</th>
                      <th>Price</th>
                      <th aria-label="Action" />
                    </tr>
                  </thead>
                  <tbody>
                    {(orders.data ?? []).map((o) => {
                      const c = cfg(o.market_id)
                      return (
                        <tr key={o.order_id} className="labs-position">
                          <td>
                            <strong>{marketName(o.market_id)}-PERP</strong> <span className={`p-sidetag ${o.side === 0 ? 'long' : 'short'}`}>{o.side === 0 ? 'Buy' : 'Sell'}</span>
                            <div className="p-sub mono">#{String(o.resting_order_id)}</div>
                          </td>
                          <td>{c ? (Number(o.size_steps) * Number(c.step_size)).toString() : `${String(o.size_steps)} steps`}</td>
                          <td>{c ? price(Number(o.price_ticks) * Number(c.step_price)) : `${String(o.price_ticks)} ticks`}</td>
                          <td className="p-act">
                            <button
                              className="p-btn-sm"
                              disabled={!key.signer || !!busy}
                              data-testid="pg-cancel"
                              onClick={() =>
                                void step('Cancel order', async () => {
                                  const r = await risexTestnet.cancelOrder(account!, key.signer!, Number(o.market_id), BigInt(String(o.resting_order_id)), o.order_id)
                                  const tx = String(r.tx_hash ?? r.transaction_hash ?? '')
                                  add({ tone: 'good', text: `Cancelled resting order ${o.resting_order_id}`, tx, testid: 'pg-cancel-ok' })
                                  return tx
                                })
                              }
                            >
                              Cancel
                            </button>
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </Panel>
          <section className="card p-activity" data-testid="pg-log">
            <div className="card-head">
              <h2>What happened</h2>
            </div>
            {!log.length && <p className="p-none">Each step’s result appears here, with a link to its transaction.</p>}
            <ol className="g-log">
              {log.map((l) => (
                <li key={l.id} className={`g-log-${l.tone}`} data-testid={l.testid}>
                  <span className="g-log-dot" aria-hidden="true">
                    {l.tone === 'good' ? '✓' : '!'}
                  </span>
                  <span>{l.text}</span>
                  {l.tx && /^0x[0-9a-fA-F]{64}$/.test(l.tx) && (
                    <a href={explorerTestnetTx(l.tx)} target="_blank" rel="noreferrer">
                      tx ↗
                    </a>
                  )}
                </li>
              ))}
            </ol>
          </section>
        </div>
      </div>
    </>
  )
}
