import { describe, expect, it } from 'vitest'
import { BaseError, ContractFunctionRevertedError, encodeErrorResult, parseUnits } from 'viem'
import { OrderType, Side, StpMode, TimeInForce, packOrder } from '@dojima/risex'
import { labsAddress, labsAddresses } from './addresses'
import { describeLabsError, revertCall } from '../kit/errors'
import { computeHookGauges, lossTodayLine, oversizedOrder, summarizeVerdicts } from '../pages/HooksLab'
import { resolveRoute } from '../routes'
import { anyHookAbi, dailyLossAbi, hooksInterface, riskCapAbi, stopLossAbi } from './interfaces'
import { toSteps } from '../kit/market'

describe('order word', () => {
  it('counts whole venue steps and refuses fractions', () => {
    expect(toSteps('0.001', '0.000001', 'Size')).toBe(1000)
    expect(toSteps('74000.1', '0.1', 'Price')).toBe(740001)
    expect(toSteps('0.0000015', '0.000001', 'Size')).toMatch(/multiple/)
    expect(toSteps('0', '0.1', 'Price')).toMatch(/above zero/)
  })
  it('decodes back to the fields RisexOrderLib.decode reads', () => {
    const d = packOrder({ marketId: 2, sizeSteps: 100, priceTicks: 210_000, side: Side.Sell, postOnly: false, reduceOnly: true, stpMode: StpMode.ExpireMaker, orderType: OrderType.Limit, timeInForce: TimeInForce.IOC })
    const flags = Number((d >> 6n) & 0xffn)
    expect(Number(d >> 70n)).toBe(2)
    expect(Number((d >> 38n) & 0xffffffffn)).toBe(100)
    expect(Number((d >> 14n) & 0xffffffn)).toBe(210_000)
    expect(flags & 1).toBe(1) // sell
    expect(flags & 4).toBe(4) // reduce-only
    expect((flags >> 5) & 1).toBe(1) // limit
    expect(flags >> 6).toBe(3) // IOC
  })
})

describe('experiment ABIs', () => {
  const names = (abi: readonly { type: string; name?: string }[]) => abi.filter((e) => e.type === 'function').map((e) => e.name)
  it('carry the entry points the pages call', () => {
    expect(names(hooksInterface.abi)).toEqual(expect.arrayContaining(['placeOrder', 'hooksOf', 'setHooks']))
  })
})

describe('revert messages', () => {
  it('turns a missing order role into the waiting state, naming the gateway', () => {
    const data = encodeErrorResult({ abi: hooksInterface.abi, errorName: 'AccessManagedUnauthorized', args: [labsAddresses.proxies.hooks] })
    const err = new BaseError('call failed', { cause: new ContractFunctionRevertedError({ abi: hooksInterface.abi, data, functionName: 'placeOrder' }) })
    expect(describeLabsError(err)).toMatch(/^Waiting for order role: .*hooks gateway does not hold AccessManager role 14/)
  })

  it('decodes hook refusal reasons with exact numbers for size cap, leverage cap, daily loss, and stop loss', () => {
    const sizeData = encodeErrorResult({ abi: riskCapAbi, errorName: 'OrderTooLarge', args: [parseUnits('1086.44', 18), parseUnits('500', 18)] })
    const sizeErr = new BaseError('revert', { cause: new ContractFunctionRevertedError({ abi: anyHookAbi, data: sizeData, functionName: 'beforeOrder' }) })
    expect(describeLabsError(sizeErr)).toBe('A rule refused it: the order is $1086.44, above the $500.00 size cap.')

    const levData = encodeErrorResult({ abi: riskCapAbi, errorName: 'LeverageTooHigh', args: [36_000, 30_000] })
    const levErr = new BaseError('revert', { cause: new ContractFunctionRevertedError({ abi: anyHookAbi, data: levData, functionName: 'afterOrder' }) })
    expect(describeLabsError(levErr)).toBe('A rule refused it: post-fill leverage would be 3.60×, above the 3.00× leverage cap.')

    const lossData = encodeErrorResult({ abi: dailyLossAbi, errorName: 'DailyLossReached', args: [parseUnits('52.4', 18), parseUnits('50', 18)] })
    const lossErr = new BaseError('revert', { cause: new ContractFunctionRevertedError({ abi: anyHookAbi, data: lossData, functionName: 'beforeOrder' }) })
    expect(describeLabsError(lossErr)).toMatch(/daily loss limit is reached.*\$52\.40 of \$50\.00 allowed today/)

    const stopData = encodeErrorResult({ abi: stopLossAbi, errorName: 'StopLossTriggered', args: [2, parseUnits('1790', 18), parseUnits('1800', 18)] })
    const stopErr = new BaseError('revert', { cause: new ContractFunctionRevertedError({ abi: anyHookAbi, data: stopData, functionName: 'beforeOrder' }) })
    expect(describeLabsError(stopErr)).toMatch(/stop-loss triggered on market 2.*\$1,790\.00 crossed stop \$1,800\.00/)
  })
})

describe('revertCall', () => {
  it('returns the decoded error name and arguments as the chain returned them', () => {
    const data = encodeErrorResult({ abi: dailyLossAbi, errorName: 'DailyLossReached', args: [5n, 4n] })
    const err = new BaseError('revert', { cause: new ContractFunctionRevertedError({ abi: anyHookAbi, data, functionName: 'beforeOrder' }) })
    expect(revertCall(err)).toEqual({ name: 'DailyLossReached', text: 'DailyLossReached(5, 4)' })
    expect(revertCall(new Error('network'))).toBeUndefined()
  })
})

describe('HooksLab verdict summaries and gauges', () => {
  const riskAddr = labsAddress('hooks.riskCapHook')!
  const dailyAddr = labsAddress('hooks.dailyLossHook')!

  it('summarizes allowed, refused, and reduce-only bypassed verdicts', () => {
    const allowed = summarizeVerdicts([
      { hook: riskAddr, ok: true, reason: 'allows' },
      { hook: dailyAddr, ok: true, reason: 'allows' },
    ])
    expect(allowed.status).toBe('allowed')
    expect(allowed.headline).toMatch(/pre-order check \(beforeOrder\) passed for all 2 rules/)
    expect(allowed.detail).toMatch(/Only beforeOrder was checked/)

    const refused = summarizeVerdicts([
      { hook: riskAddr, ok: false, reason: 'A rule refused it: the order is $1086.44, above the $500.00 size cap.', solidityError: 'OrderTooLarge', revert: 'OrderTooLarge(1, 2)' },
      { hook: dailyAddr, ok: true, reason: 'allows' },
    ])
    expect(refused.status).toBe('refused')
    expect(refused.hookName).toBe('RiskCapHook')
    expect(refused.solidityError).toBe('OrderTooLarge')
    expect(refused.stage).toBe('beforeOrder')
    expect(refused.headline).toBe('Refused by RiskCapHook in beforeOrder: OrderTooLarge(1, 2)')

    // The refusing hook is named, whichever it is
    const daily = summarizeVerdicts([
      { hook: riskAddr, ok: true, reason: 'allows' },
      { hook: dailyAddr, ok: false, reason: 'limit', solidityError: 'DailyLossReached', revert: 'DailyLossReached(3, 2)' },
    ])
    expect(daily.hookName).toBe('DailyLossHook')
    expect(daily.solidityError).toBe('DailyLossReached')

    // A failure with no decoded revert is not shown as a refusal, and no error name is invented
    const failed = summarizeVerdicts([{ hook: dailyAddr, ok: false, reason: 'The RISE testnet node did not answer.' }])
    expect(failed.status).toBe('error')
    expect(failed.solidityError).toBeUndefined()

    const bypassed = summarizeVerdicts([{ hook: riskAddr, ok: true, reason: 'skipped', stage: 'bypass' }], true)
    expect(bypassed.status).toBe('bypassed')
    expect(bypassed.hookName).toBe('HookGateway')
  })

  it('computes daily loss and leverage gauge metrics accurately', () => {
    const open = computeHookGauges({
      lossToday: parseUnits('2.97', 18),
      dailyLimit: parseUnits('50', 18),
      capOrder: parseUnits('1000', 18),
      capLeverageBps: 30_000,
      equity: parseUnits('997.03', 18),
      openNotional: 100,
    })
    expect(open.dailyLocked).toBe(false)
    expect(open.dailyRemainingUsd).toBeCloseTo(47.03, 2)
    expect(open.maxOrderUsd).toBe(1000)
    expect(open.maxLeverage).toBe(3)

    const locked = computeHookGauges({
      lossToday: parseUnits('0.30', 18),
      dailyLimit: parseUnits('0.25', 18),
      capOrder: parseUnits('500', 18),
      capLeverageBps: 30_000,
      equity: parseUnits('99.70', 18),
      openNotional: 0,
    })
    expect(locked.dailyLocked).toBe(true)
    expect(locked.dailyRemainingUsd).toBe(0)
    expect(locked.dailyPct).toBe(100)
  })

  it('never prints a negative loss: a deposit makes lossToday negative on the deployed hook', () => {
    expect(lossTodayLine(parseUnits('0.1', 18), parseUnits('0.25', 18))).toBe('$0.1 of $0.25')
    expect(lossTodayLine(parseUnits('-50', 18), parseUnits('0.25', 18))).toBe('$0 of $0.25 · up $50 today, deposits included')
    expect(lossTodayLine(parseUnits('-50', 18))).toBe('$0 · up $50 today, deposits included')
  })
})

describe('guided flow helpers', () => {
  it('picks the smallest 0.1 ETH step over the size cap at the live price', () => {
    // 0.6 ETH at $1,640 is about $987 with the 0.3% band: under a $1,000 cap, so 0.7 is the first refusal
    expect(oversizedOrder(1000, 1640).size).toBe('0.7')
    expect(oversizedOrder(1000, 1950).size).toBe('0.6')
    expect(oversizedOrder(500, 1640).size).toBe('0.4')
    expect(oversizedOrder(undefined, 1640).size).toBe('0.6')
    for (const [cap, mark] of [[1000, 1640], [250, 3000], [2000, 1234.5]]) {
      const size = Number(oversizedOrder(cap, mark).size)
      expect(size * mark * 1.003).toBeGreaterThan(cap)
      expect((size - 0.1) * mark * 1.003).toBeLessThanOrEqual(cap + 1e-9)
    }
  })
  it('keeps the old Details address and How it works sections on one page', () => {
    expect(resolveRoute('#/labs/details')).toBe('/labs/how')
    expect(resolveRoute('#/labs/how')).toBe('/labs/how')
    expect(resolveRoute('#/labs/how/rules')).toBe('/labs/how')
    expect(resolveRoute('#/nowhere')).toBe('/labs/hooks')
  })
})
