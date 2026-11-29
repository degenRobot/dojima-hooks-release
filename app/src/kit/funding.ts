/** The RISEx testnet faucet credits this much, once per wallet, to the wallet's RISEx balance (not the wallet). */
export const FAUCET_USDC = 1_000_000_000n

export type FundingPlan = {
  /** Claim from the RISEx faucet first. */
  claim: boolean
  /** USDC (6 decimals) to move from the wallet's RISEx balance into the wallet. */
  withdraw: bigint
}

export const RISEX_UNREAD = 'Could not read your RISEx balance: try again in a moment'

/**
 * How to have `amount` USDC in the wallet: use the wallet first, then the wallet's RISEx balance, then the faucet.
 * A string when even the faucet would not cover it, or when the RISEx balance is unknown and the wallet is short.
 * `faucetUsed` drops the faucet once a claim was made or refused.
 */
export function fundingPlan(amount: bigint, wallet: bigint, risexFree: bigint | undefined, faucetUsed = false): FundingPlan | string {
  if (amount <= wallet) return { claim: false, withdraw: 0n }
  // Unknown (the read failed): never plan a claim off it.
  if (risexFree === undefined) return RISEX_UNREAD
  const need = amount - wallet
  if (need <= risexFree) return { claim: false, withdraw: need }
  if (!faucetUsed && need <= risexFree + FAUCET_USDC) return { claim: true, withdraw: need }
  const most = wallet + risexFree + (faucetUsed ? 0n : FAUCET_USDC)
  return `At most ${(Number(most) / 1e6).toLocaleString('en-US', { maximumFractionDigits: 2 })} USDC: wallet, RISEx balance${faucetUsed ? '' : ' and the faucet'}`
}

/** USDC (6 decimals) from a RISEx free-collateral figure, rounded down so a withdraw never asks for a cent too many. */
export function usdcUnits(n: number | undefined) {
  return n && n > 0 ? BigInt(Math.floor(n * 1e6)) : 0n
}
