/**
 * How it works (#/labs/how, and the old #/labs/details): Hooks explained against Uniswap v4 hooks. A hero, a sticky
 * section index, seven numbered sections with two figures and one interactive example. Every claim here is checked
 * against contracts/src/hooks, docs/research/hooks-limits-2026-11.md and deploy/testnet.json; contract and function
 * names stay in the Details folds.
 */
import { useMemo, useRef } from 'react'
import type { Address } from 'viem'
import { Facts, Figure, Head, Index, LinkCard, More, Plate, Rv, Sec, useActiveSection, useHashLanding, type Section } from '../explainer'
import deployment from '../../../deploy/testnet.json'
import { labsAddress, labsAddresses } from '../hooks/addresses'
import { LIVE_ALLOWED_TX, LIVE_CLOSE_TX, LIVE_REFUSAL_TX } from '../hooks/rules'
import { AddrLink, useProxyState } from '../kit/components'
import { explorerTestnetTx } from '../kit/onchain'
import { closePath, heroTrip, orderTrip } from './how/figures'
import { TryRule } from './how/TryRule'
import './how/how.css'

const BASE = '/labs/how'
const V4_DOCS = 'https://docs.uniswap.org/contracts/v4/concepts/hooks'
const REPO = 'https://github.com/degenRobot/dojima-hooks-release'
const HUB = import.meta.env.BASE_URL !== '/' ? '/' : 'https://labs.dojima-fi.xyz'

const SECTIONS: readonly Section[] = [
  { id: 'what', title: 'What a hook is', short: 'Hooks' },
  { id: 'v4', title: 'Like Uniswap v4', short: 'v4' },
  { id: 'rules', title: 'The rules you can use', short: 'Rules' },
  { id: 'closes', title: 'Closes always work', short: 'Closes' },
  { id: 'try', title: 'Try a rule', short: 'Try' },
  { id: 'limits', title: 'What does not work yet', short: 'Limits' },
  { id: 'more', title: 'Sources and links', short: 'Sources' },
]

const Tx = ({ hash, children }: { hash: string; children: string }) => (
  <a className="link" href={explorerTestnetTx(hash)} target="_blank" rel="noreferrer">
    {children}
  </a>
)

const COMPARE: { row: string; v4: string; ours: string; diff?: boolean }[] = [
  { row: 'Runs around', v4: 'Every swap in one pool', ours: 'Every order from one account' },
  { row: 'The two calls', v4: 'beforeSwap and afterSwap', ours: 'beforeOrder and afterOrder' },
  { row: 'Called by', v4: 'The PoolManager', ours: 'The hook gateway' },
  { row: 'A revert', v4: 'Undoes the swap', ours: 'Undoes the order and its fill' },
  { row: 'Who picks the hooks', v4: 'Whoever creates the pool, fixed for its life', ours: 'The account owner, and they can change them at any time', diff: true },
  { row: 'How many', v4: 'One hook contract per pool', ours: 'An ordered list of up to eight; the first refusal wins', diff: true },
  {
    row: 'What a hook can do',
    v4: 'Change the swap’s amounts with deltas, set a dynamic fee, take its own cut',
    ours: 'Allow or refuse. It cannot change the order or take a fee',
    diff: true,
  },
  { row: 'Who it applies to', v4: 'Anyone who swaps in the pool', ours: 'Orders the account sends through the gateway; closes and cancels skip it', diff: true },
]

const RULES: { title: string; when: ('Before' | 'After')[]; checks: string; after?: string; refusal: React.ReactNode; note?: string }[] = [
  {
    title: 'Order size and leverage cap',
    when: ['Before', 'After'],
    checks: 'The order’s worst-case value, its size at the higher of its limit price and the mark, against your cap.',
    after: 'The traded market’s leverage, position value over account value, against your maximum, using the real fill.',
    refusal: (
      <>
        0.6 ETH, about $1,171, against a $1,000 cap: <Tx hash={LIVE_REFUSAL_TX}>refused before it reached RISEx</Tx>.
      </>
    ),
  },
  {
    title: 'Daily loss limit',
    when: ['Before', 'After'],
    checks: 'How far account value has fallen since the day’s first order (days run in UTC). At your limit, no new risk until the next day.',
    after: 'The same line again, so an order whose own fee or spread crosses it is undone too.',
    refusal: 'Down $50 today with a $50 limit: the next order that adds risk is refused until midnight UTC.',
    note: 'The deployed version counts a deposit as a gain and a withdrawal as a loss.',
  },
  {
    title: 'Delegate limits',
    when: ['Before'],
    checks: 'Lets someone you name trade for you within an expiry, a list of markets, a per-order cap and a total budget. You, the owner, are never limited by it.',
    refusal: 'An operator whose budget is spent, or whose expiry has passed, is refused.',
  },
]

function Hero() {
  return (
    <section className="xp-hero">
      <div className="xp-hero__copy">
        <p className="eyebrow">How it works</p>
        <h1 className="xp-h1">Rules that run around every order</h1>
        <p className="lede">
          Uniswap v4 lets a pool run your contract before and after every swap. Hooks let a trading account run rules before and after every order on
          RISEx, in the same transaction.
        </p>
        <div className="xp-specs" aria-label="What is live">
          <span className="xp-spec">RISE testnet</span>
          <span className="xp-spec">3 rules deployed</span>
          <span className="xp-spec">One transaction</span>
          <span className="xp-spec later">Stop loss · not deployed</span>
        </div>
        <div className="xp-actions">
          <a className="btn btn-primary" href="#/labs/hooks">
            Try it
          </a>
          <a className="btn btn-ghost" href={`#${BASE}/try`}>
            Try a rule here
          </a>
        </div>
      </div>
      <div className="xp-hero__art how-hero-art">
        <Figure wide={heroTrip()} />
      </div>
    </section>
  )
}

function Addresses() {
  const role = useProxyState('hooks').data?.role
  const rows: [string, Address | undefined][] = [
    ['Hook gateway', labsAddresses.proxies.hooks],
    ['Gateway implementation', labsAddress('hooks.gatewayImplementation')],
    ['Order size and leverage cap', labsAddress('hooks.riskCapHook')],
    ['Daily loss limit', labsAddress('hooks.dailyLossHook')],
    ['Delegate limits', labsAddress('hooks.delegateCapHook')],
    ['Demo account', labsAddress('hooks.demoGatewaySubAccount')],
    ['RISEx router', labsAddresses.risex.router],
  ]
  return (
    <Rv className="xp-table-wrap how-addresses">
      <table className="xp-table">
        <thead>
          <tr>
            <th>Contract</th>
            <th>RISE testnet address</th>
          </tr>
        </thead>
        <tbody>
          {rows.map(([k, a]) => (
            <tr key={k}>
              <td>{k}</td>
              <td>{a ? <AddrLink a={a} /> : 'Not in deploy/testnet.json'}</td>
            </tr>
          ))}
          <tr>
            <td>Gateway’s order role on RISEx</td>
            <td>
              <span className={`xp-tag ${role === 'granted' ? 'ok' : role ? 'warn' : ''}`}>
                {role === 'granted' ? 'Granted, no delay' : role === 'delayed' ? 'Scheduled, delay pending' : role ? 'Not granted' : 'Reading…'}
              </span>
            </td>
          </tr>
        </tbody>
      </table>
    </Rv>
  )
}

export function HowItWorks() {
  const active = useActiveSection(SECTIONS, BASE)
  const art = useRef<HTMLElement>(null)
  const figs = useMemo(() => ({ trip: orderTrip(), close: closePath() }), [])
  useHashLanding(SECTIONS, BASE)

  return (
    <div className="xp how">
      <Hero />
      <div className="xp-body">
        <Index sections={SECTIONS} active={active} art={art} base={BASE} />
        <article ref={art} className="xp-main">
          <Sec id="what">
            <Head n={1} kicker="The idea" title="What a hook is">
              A hook is a small contract your account registers as a rule. Every order that can add risk goes through a gateway, which asks each rule before the
              order is placed and again after it fills. It is all one transaction, so a refusal at any point undoes the trade.
            </Head>
            <Plate
              n={1}
              title="One order, start to finish"
              {...figs.trip}
              caption="The highlighted path is an allowed order. The owner, or an operator the owner named, sends it. A refusal anywhere sends the whole transaction back with nothing changed."
            />
            <Facts
              items={[
                ['One transaction', 'rules, order and fill together'],
                ['Up to eight rules', 'run in the order you set'],
                ['First refusal wins', 'later rules are not asked'],
              ]}
            />
            <More
              items={[
                <>
                  <b>HookGateway.placeOrder</b>(account, data, hookData[]) checks <span className="mono">isTrader(caller)</span> (the owner or an operator), calls{' '}
                  <b>beforeOrder</b>(ctx, data) on each registered hook, places the order with RISEx’s <span className="mono">router.placePerpsOrder</span>, then
                  calls <b>afterOrder</b>(ctx, orderId, sizeBefore, sizeAfter, data) on each hook.
                </>,
                <>
                  A hook sees the account, the caller, the order word, market, size, limit price, side and the reduce-only flag (<b>IOrderHook.OrderContext</b>).
                </>,
                <>
                  <b>GatewaySubAccount</b> has no key. Its <span className="mono">isValidSignature</span> accepts only the digest the gateway approved for it during
                  its own router call, so the gateway is the only way to trade the account.
                </>,
                <>
                  The gateway holds RISEx AccessManager role 14, the order role, on RISE testnet. <span className="mono">MAX_HOOKS</span> is 8 and a hook may appear
                  once.
                </>,
              ]}
            />
          </Sec>

          <Sec id="v4">
            <Head n={2} kicker="If you know Uniswap v4" title="Like v4 hooks, for an account">
              v4 runs a pool’s hook around every swap. Here an account runs its rules around every order. The shape is the same; who chooses the rules, and
              what a rule may do, are not.
            </Head>
            <Rv className="xp-table-wrap">
              <table className="xp-table how-compare">
                <thead>
                  <tr>
                    <th />
                    <th>Uniswap v4</th>
                    <th>Dojima Hooks</th>
                  </tr>
                </thead>
                <tbody>
                  {COMPARE.map((r) => (
                    <tr key={r.row} className={r.diff ? 'diff' : undefined}>
                      <td>{r.row}</td>
                      <td>{r.v4}</td>
                      <td>{r.ours}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </Rv>
            <Rv className="xp-callout how-callout">
              <span>
                <b>Allow or refuse, nothing else.</b> A v4 hook can rewrite a swap’s amounts or charge a fee. Ours return nothing: a rule either lets the order
                through unchanged or reverts. The shaded rows are where the two differ.{' '}
                <a className="link" href={V4_DOCS} target="_blank" rel="noreferrer">
                  Uniswap’s hook docs
                </a>
              </span>
            </Rv>
            <More
              items={[
                <>
                  <b>beforeOrder</b> and <b>afterOrder</b> return nothing. A hook’s only answer is to return (allow) or revert (refuse); the order word reaches RISEx
                  exactly as the caller sent it.
                </>,
                <>
                  Hooks may keep their own records: <b>DelegateCapHook</b> stores what each delegate has spent, <b>DailyLossHook</b> the day’s starting equity. The
                  examples check that the caller is their gateway before writing (<span className="mono">onlyGateway</span>).
                </>,
                <>
                  v4 reads which callbacks a hook implements from bits in the hook’s address. Here every rule receives both calls and returns early from one it does
                  not need.
                </>,
                <>
                  The owner sets the list with <b>GatewaySubAccount.setHooks</b>, which replaces it on the gateway. v4 fixes a pool’s hook in its PoolKey at
                  initialisation.
                </>,
              ]}
            />
          </Sec>

          <Sec id="rules">
            <Head n={3} kicker="Examples" title="The rules you can use">
              Three rules are deployed on RISE testnet, and any hooked account can register them. Each is its own contract, and the account’s owner sets its
              numbers.
            </Head>
            <div className="xp-cards how-rules">
              {RULES.map((r, i) => (
                <Rv key={r.title} className="xp-card raised" delay={i * 70}>
                  <h3>
                    {r.title}
                    {r.when.map((w) => (
                      <span key={w} className="xp-tag key">
                        {w}
                      </span>
                    ))}
                  </h3>
                  <dl className="xp-kv">
                    <div>
                      <dt>{r.after ? 'Before' : 'Checks'}</dt>
                      <dd>{r.checks}</dd>
                    </div>
                    {r.after && (
                      <div>
                        <dt>After</dt>
                        <dd>{r.after}</dd>
                      </div>
                    )}
                    <div>
                      <dt>Refuses</dt>
                      <dd>{r.refusal}</dd>
                    </div>
                  </dl>
                  {r.note && <p className="how-note">{r.note}</p>}
                </Rv>
              ))}
              <Rv className="xp-card dim" delay={210}>
                <h3>
                  Stop loss <span className="xp-tag warn">Written, not deployed</span>
                </h3>
                <p>A stop price for one side of one market, and an account value floor. Tested on a fork of RISE testnet; no account can use it yet.</p>
              </Rv>
            </div>
            <More
              items={[
                <>
                  <b>RiskCapHook</b>: <span className="mono">setCap(account, maxOrderNotional, maxLeverageBps)</span>. Refuses with{' '}
                  <span className="mono">OrderTooLarge(notional, cap)</span> before and <span className="mono">LeverageTooHigh(leverageBps, cap)</span> after.
                </>,
                <>
                  <b>DailyLossHook</b>: <span className="mono">setLimit(account, maxDailyLoss)</span>; the day starts at the first order or{' '}
                  <span className="mono">checkpoint</span> of each UTC day. Refuses with <span className="mono">DailyLossReached(loss, limit)</span>.{' '}
                  <span className="mono">recordTransfer</span> exists in the source but not in the deployed contract, which is not upgradeable.
                </>,
                <>
                  <b>DelegateCapHook</b>: <span className="mono">setCap(account, delegate, expiry, marketMask, maxOrder, budget)</span>. Refuses with{' '}
                  <span className="mono">DelegateNotAllowed</span>, <span className="mono">DelegateExpired</span>, <span className="mono">MarketNotAllowed</span>,{' '}
                  <span className="mono">OrderTooLarge</span> or <span className="mono">BudgetExceeded</span>. The market list covers market ids below 64.
                </>,
                <>
                  <b>StopLossHook</b> refuses with <span className="mono">StopLossTriggered</span> or <span className="mono">EquityFloorBreached</span>;{' '}
                  <span className="mono">checkStop</span> is a read. It is not in the deploy script or deploy/testnet.json.
                </>,
                <>
                  Live on RISE testnet: <Tx hash={LIVE_ALLOWED_TX}>an allowed 0.1 ETH order</Tx> that ran all three rules, and{' '}
                  <Tx hash={LIVE_REFUSAL_TX}>the 0.6 ETH refusal</Tx>, <span className="mono">OrderTooLarge(1170.78e18, 1000e18)</span>.
                </>,
              ]}
            />
          </Sec>

          <Sec id="closes">
            <Head n={4} kicker="Safety" title="Closes always work">
              A strict rule, or a broken one, must never trap a position. So reduce-only orders and cancels go straight past every rule, and changing your rules
              never calls one.
            </Head>
            <Plate
              n={2}
              title="What skips the rules"
              {...figs.close}
              caption="The gateway itself checks that a reduce-only order did not grow the position. That check belongs to the gateway, not to a rule, so no rule can switch it off."
            />
            <Facts
              items={[
                ['Reduce-only order', 'no rule is asked'],
                ['Cancel', 'no rule is asked'],
                ['Change your rules', 'never calls a rule'],
              ]}
            />
            <More
              items={[
                <>
                  For a reduce-only order <b>placeOrder</b> uses an empty hook list, then reverts with{' '}
                  <span className="mono">ReduceOnlyAddedRisk(sizeBefore, sizeAfter)</span> if the position grew.
                </>,
                <>
                  <b>cancelOrder</b> runs no hooks. <b>setHooks</b> stores the list without calling any hook, so a reverting or gas-heavy hook can always be removed.
                </>,
                <>
                  <b>updateLeverage</b> (owner only) runs no hooks either: it changes RISEx margin settings, not a position.
                </>,
                <>
                  Live: <Tx hash={LIVE_CLOSE_TX}>a 0.1 ETH reduce-only close</Tx> that skipped all three rules.
                </>,
              ]}
            />
          </Sec>

          <Sec id="try">
            <Head n={5} kicker="Interactive" title="Try a rule">
              Pick a size cap and an order. The demo account’s rules, as deployed, answer for real; nothing is signed.
            </Head>
            <Rv>
              <TryRule />
            </Rv>
            <Rv className="how-go">
              <a className="link" href="#/labs/hooks">
                Send real orders from your own account on the Hooks page
              </a>
            </Rv>
          </Sec>

          <Sec id="limits">
            <Head n={6} kicker="Today" title="What does not work yet">
              Hooks run on chain on RISE testnet today. These are the edges, in plain words.
            </Head>
            <div className="xp-cards how-limits">
              {(
                [
                  ['No hosted API path', 'RISEx’s API expects an ordinary wallet signature, so it will probably refuse a hooked account’s. Hooked accounts trade on chain through the gateway, from a browser key or a relayer.'],
                  ['After-fill checks see immediate fills only', 'An order that rests on the book and fills later never comes back through the gateway, so the after-fill checks do not run for it.'],
                  ['Liquidations skip hooks', 'RISEx liquidates an account in its own contracts, without the gateway.'],
                  ['Nothing runs on a price move', 'A contract runs only when someone sends a transaction. A stop rule can refuse new risk past its price, but the owner or an operator still has to send the close.'],
                  ['Mainnet needs RISE', 'RISE has to grant the gateway its order role on mainnet, with no delay, and gateway upgrades should be locked first.'],
                  ['Deposits move the loss line', 'The deployed daily loss rule counts a deposit as a gain and a withdrawal as a loss. The fix is written and needs a redeploy.'],
                ] as const
              ).map(([t, p], i) => (
                <Rv key={t} className="xp-card" delay={(i % 2) * 70}>
                  <h3>{t}</h3>
                  <p>{p}</p>
                </Rv>
              ))}
            </div>
            <More
              items={[
                <>RISEx documents the API’s <span className="mono">permit.signature</span> as 64 or 65 bytes, so an ERC-1271 envelope is unlikely to be accepted. Open ask to RISE: accept ERC-1271 on the API.</>,
                <>
                  <b>afterOrder</b> sees <span className="mono">sizeBefore == sizeAfter</span> when an order rests. A rule that must see the fill should require
                  immediate orders or bound the worst case in <b>beforeOrder</b>.
                </>,
                <>
                  On mainnet, <span className="mono">router.placePerpsOrder</span> needs AccessManager role 14 with zero execution delay; a delay reverts with{' '}
                  <span className="mono">AccessManagerNotScheduled</span>.
                </>,
                <>The gateway is an upgradeable proxy. Its ProxyAdmin is shared with other Dojima testnet experiments.</>,
                <>The gateway puts no price bound on reduce-only orders; an operator’s close should be bounded before mainnet.</>,
                <>The contracts are unaudited. Use test funds only.</>,
              ]}
            />
          </Sec>

          <Sec id="more" className="xp-sec--end">
            <Rv className="xp-end">
              <h2 className="xp-h2">Sources and links</h2>
            </Rv>
            <Addresses />
            <Rv className="xp-links how-links">
              <LinkCard href="#/labs/hooks" title="Try it" sub="Set a rule and send an order" />
              <LinkCard href="#/labs/playground" title="Playground" sub="Call the contracts directly" />
              <LinkCard href={REPO} title="Code" sub="Contracts, app and research notes" external />
              <LinkCard href={V4_DOCS} title="Uniswap v4 hooks" sub="The design this follows" external />
              <LinkCard href={HUB} title="Dojima Labs" sub="Other testnet experiments" external={HUB.startsWith('http')} />
            </Rv>
            <More
              summary="Details · sources"
              items={[
                <>
                  Contracts: <b>HookGateway</b>, <b>GatewaySubAccount</b>, <b>IOrderHook</b>, <b>RiskCapHook</b>, <b>DailyLossHook</b>, <b>DelegateCapHook</b>,{' '}
                  <b>StopLossHook</b> (not deployed), in contracts/src/hooks.
                </>,
                <>
                  Deployed at block {deployment.hooks.deployedAtBlock.toLocaleString('en-US')} from commit {deployment.hooks.commit}; runtime
                  bytecode of all four deployed contracts matches that commit. The current DailyLossHook source is newer than the deployed one.
                </>,
                <>Research notes with live transactions: docs/research/hooks-limits-2026-11.md.</>,
              ]}
            />
          </Sec>
        </article>
      </div>
    </div>
  )
}
