import { useState } from 'react'
import type { Field, ReviewLine } from './ticket'
import { useVenueBook, useVenueMarkets } from '../market/venue'

/** How far from mark an immediate order may fill. Inside RISEx's band and the gateways' own price checks. */
export const IOC_BAND = 0.003

export type OrderContext = {
  /** Account equity on RISEx in USDC, for the leverage line. */
  equity?: number
  /** Open notional on RISEx in USDC (sum of |size| × mark). */
  notional?: number
  /** Builder fee in parts per million, when the path tags orders. */
  builderPpm?: number
}

const fmt = (n: number, d = 2) => n.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d })

type Level = { price: string; quantity: string }

/**
 * What an immediate order at `limit` can fill against the live book: the size on offer at or better than the
 * limit, and the best opposite price. An IOC that finds nothing simply expires, so the form says so first.
 */
export function bookFill(book: { bids: Level[]; asks: Level[] } | undefined, buy: boolean, limit: number) {
  const side = buy ? book?.asks : book?.bids
  if (!Array.isArray(side)) return undefined
  const ok = side.filter((l) => (buy ? Number(l.price) <= limit : Number(l.price) >= limit))
  return { size: ok.reduce((s, l) => s + Number(l.quantity), 0), best: side[0] ? Number(side[0].price) : undefined }
}

/** The reason an immediate order cannot fill now, from the live book, or undefined when it can. */
export function liquidityProblem(fill: ReturnType<typeof bookFill>, size: number, buy: boolean, coin: string, mark?: number) {
  if (!fill || !(size > 0)) return undefined
  if (fill.size >= size - 1e-12) return undefined
  const who = buy ? 'sellers' : 'buyers'
  if (fill.size === 0)
    return fill.best && mark ? `No ${who} within 0.3% now (best ${(Math.abs(fill.best / mark - 1) * 100).toFixed(1)}% away)` : `No ${who} within 0.3% of mark now`
  return `Only ${fill.size.toPrecision(3)} ${coin} on offer within 0.3%`
}

/** A price rounded to the market's tick, as text with no trailing noise. */
function roundToTick(p: number, step: string, up: boolean) {
  const s = Number(step)
  const ticks = up ? Math.ceil(p / s) : Math.floor(p / s)
  const decimals = (step.split('.')[1] ?? '').length
  return (ticks * s).toFixed(decimals)
}

/**
 * State and fields for an immediate (fill-or-cancel) order: market pills, Long/Short, size in the market's
 * coin, a limit price that defaults to mark ± 0.3% so it fills now, and reduce-only. The values feed
 * `limitIocWord` unchanged, so the encoded order is the same as before.
 */
export function useOrderForm(initial: Partial<Record<string, string>> = {}) {
  const markets = useVenueMarkets().data
  const [values, setValues] = useState<Record<string, string>>({ market: '2', side: 'buy', size: '', price: '', reduceOnly: 'no', ...initial })
  const m = markets?.find((x) => x.market_id === values.market)
  const coin = values.market === '1' ? 'BTC' : 'ETH'
  const mark = m ? Number(m.mark_price) : undefined
  const buy = values.side !== 'sell'
  const auto = mark !== undefined && m ? roundToTick(buy ? mark * (1 + IOC_BAND) : mark * (1 - IOC_BAND), m.config.step_price, buy) : undefined
  const price = values.price.trim() || auto
  const min = m?.config.min_order_size
  const book = useVenueBook(Number(values.market), 20).data
  const fill = price ? bookFill(book, buy, Number(price)) : undefined

  const fields: Field[] = [
    { name: 'market', label: 'Market', kind: 'market' },
    { name: 'side', label: 'Side', kind: 'side' },
    {
      name: 'size',
      label: 'Size',
      kind: 'amount',
      token: coin,
      decimals: 18,
      placeholder: min ?? '0',
      hint: min ? `Minimum ${min} ${coin}` : undefined,
    },
    {
      name: 'price',
      label: 'Limit price',
      kind: 'amount',
      token: 'USDC',
      decimals: 18,
      optional: true,
      placeholder: auto ?? '0',
      hint: mark !== undefined ? `Mark ${fmt(mark)} · blank fills within 0.3% of mark` : undefined,
    },
    { name: 'reduceOnly', label: 'Reduce only', kind: 'toggle', hint: 'Only shrinks a position, never opens one' },
  ]

  /** The values to encode: the auto price filled in when the box is blank. */
  const resolved = { ...values, price: price ?? '' }

  /** Size rules only (minimum, step): enough for a pre-check that sends nothing. */
  function checkSize(v: Record<string, string>) {
    if (!m) return 'Loading market…'
    const size = Number(v.size)
    if (min && size > 0 && size < Number(min)) return `Minimum size is ${min} ${coin}`
    const step = Number(m.config.step_size)
    if (size > 0 && Math.abs(Math.round(size / step) * step - size) > step / 1e6) return `Size must be a multiple of ${m.config.step_size}`
    return undefined
  }
  function check(v: Record<string, string>) {
    return checkSize(v) ?? liquidityProblem(fill, Number(v.size), buy, coin, mark)
  }

  function review(ctx: OrderContext = {}): ReviewLine[] | null {
    const size = Number(values.size)
    const p = Number(price)
    if (!(size > 0) || !(p > 0)) return null
    const notional = size * p
    const lines: ReviewLine[] = [
      ['Order', `${buy ? 'Buy' : 'Sell'} ${values.size} ${coin}${values.reduceOnly === 'yes' ? ', reduce only' : ''}`],
      ['Limit price', `${fmt(p)} USDC${values.price.trim() ? '' : ' (auto)'}`],
      ['Value', `≈ ${fmt(notional)} USDC`],
    ]
    if (ctx.builderPpm) lines.push(['Builder fee', `${fmt((notional * ctx.builderPpm) / 1e6, 4)} USDC (${(ctx.builderPpm / 10_000).toFixed(3)}%)`])
    if (ctx.equity !== undefined && ctx.equity > 0) {
      const after = ((ctx.notional ?? 0) + (values.reduceOnly === 'yes' ? -notional : notional)) / ctx.equity
      lines.push(['Leverage after', <span className={after > 10 ? 'warn' : ''}>{`${fmt(Math.max(after, 0), 1)}×`}</span>])
    }
    if (mark !== undefined && values.price.trim()) {
      const away = (p / mark - 1) * 100
      if (Math.abs(away) > IOC_BAND * 100) lines.push(['Away from mark', <span className="warn">{`${away > 0 ? '+' : ''}${fmt(away)}%: may not fill`}</span>])
    }
    return lines
  }

  return { values, setValues, fields, resolved, check, checkSize, review, mark, coin, market: m, fill }
}
