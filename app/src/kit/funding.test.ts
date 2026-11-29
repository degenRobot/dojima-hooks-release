import { describe, expect, it } from 'vitest'
import { FAUCET_USDC, RISEX_UNREAD, fundingPlan, usdcUnits } from './funding'

const usdc = (n: number) => BigInt(n * 1e6)

describe('fundingPlan', () => {
  it('uses the wallet first', () => {
    expect(fundingPlan(usdc(50), usdc(80), 0n)).toEqual({ claim: false, withdraw: 0n })
  })
  it('then moves only the shortfall from the RISEx balance', () => {
    expect(fundingPlan(usdc(100), usdc(30), usdc(500))).toEqual({ claim: false, withdraw: usdc(70) })
  })
  it('moves faucet USDC already on RISEx into the wallet (a fresh key after step 1)', () => {
    expect(fundingPlan(usdc(50), 0n, usdc(1_000))).toEqual({ claim: false, withdraw: usdc(50) })
  })
  it('claims from the faucet when the RISEx balance is short too', () => {
    expect(fundingPlan(usdc(100), 0n, 0n)).toEqual({ claim: true, withdraw: usdc(100) })
    expect(fundingPlan(usdc(1_000), 0n, usdc(10))).toEqual({ claim: true, withdraw: usdc(1_000) })
  })
  it('refuses what even the faucet cannot cover, and drops the faucet once it was used', () => {
    expect(fundingPlan(usdc(2_000), 0n, 0n)).toMatch(/At most 1,000 USDC/)
    expect(fundingPlan(usdc(100), 0n, usdc(20), true)).toMatch(/At most 20 USDC: wallet, RISEx balance$/)
    expect(FAUCET_USDC).toBe(usdc(1_000))
  })
  it('never plans a faucet claim off a failed read, but still deposits from the wallet alone', () => {
    expect(fundingPlan(usdc(100), 0n, undefined)).toBe(RISEX_UNREAD)
    expect(fundingPlan(usdc(100), usdc(30), undefined)).toBe(RISEX_UNREAD)
    expect(fundingPlan(usdc(50), usdc(80), undefined)).toEqual({ claim: false, withdraw: 0n })
  })
})

describe('usdcUnits', () => {
  it('rounds RISEx free collateral down to whole micro-USDC', () => {
    expect(usdcUnits(12.3456789)).toBe(12_345_678n)
    expect(usdcUnits(undefined)).toBe(0n)
    expect(usdcUnits(-1)).toBe(0n)
  })
})
