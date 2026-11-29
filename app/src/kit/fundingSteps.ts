import { formatUnits, parseAbi, parseUnits, type Address } from 'viem'
import { useAccount } from 'wagmi'
import { labsAddresses } from '../hooks/addresses'
import { risexTestnet } from '../market/venue'
import { useRisexCash, useWalletBalances } from './balances'
import { describeLabsError } from './errors'
import { USDC_DECIMALS } from './fields'
import { fundingPlan, usdcUnits, type FundingPlan } from './funding'
import type { ReviewLine } from './ticket'
import type { LabsStepInput } from './wallet'

const collateralAbi = parseAbi(['function withdraw(address to, address token, uint256 amount)'])
export const fmtUsdc = (v: bigint) => Number(formatUnits(v, USDC_DECIMALS)).toLocaleString('en-US', { maximumFractionDigits: 2 })

/** Wallets that claimed (or were refused) this session: the faucet gives once per wallet, so plans stop counting on it. */
const faucetUsed = new Set<string>()
export const markFaucetUsed = (account: Address) => faucetUsed.add(account.toLowerCase())

/** Polls the wallet's RISEx balance until `need` is free to move, so the withdraw after a claim does not race it. */
async function waitForRisexCash(account: Address, need: bigint, ms = 30_000) {
  const until = Date.now() + ms
  for (;;) {
    const p = await risexTestnet.portfolio(account).catch(() => undefined)
    if (usdcUnits(Number(p?.summary?.free_collateral ?? 0)) >= need) return
    if (Date.now() > until) throw new Error('The faucet claim has not reached your RISEx balance yet. Try again in a minute.')
    await new Promise((r) => setTimeout(r, 2_000))
  }
}

/** The steps that put the USDC in the wallet: a faucet claim (no gas) and a move out of the wallet's RISEx balance. */
export function fundingSteps(plan: FundingPlan, account: Address): LabsStepInput[] {
  const steps: LabsStepInput[] = []
  if (plan.claim)
    steps.push({
      label: 'Claim 1,000 test USDC from the RISEx faucet',
      offchain: async () => {
        try {
          await risexTestnet.faucet(account)
        } catch (e) {
          throw new Error(`The RISEx faucet refused: ${describeLabsError(e)} It gives once per wallet.`)
        } finally {
          markFaucetUsed(account)
        }
        await waitForRisexCash(account, plan.withdraw)
      },
    })
  if (plan.withdraw > 0n) {
    const { collateralManager, usdc } = labsAddresses.risex
    if (!collateralManager || !usdc) throw new Error('deploy/testnet.json has no risex.collateralManager or risex.usdc')
    steps.push({ label: 'Move USDC from RISEx to your wallet', address: collateralManager, abi: collateralAbi, functionName: 'withdraw', args: [account, usdc, plan.withdraw] })
  }
  return steps
}

/**
 * The connected wallet's USDC in the wallet and on RISEx, and the plan to have an amount in the wallet. The faucet
 * credits the RISEx balance, not the wallet, so a deposit built on the wallet alone stalls a fresh key.
 */
export function useFunding() {
  const { address } = useAccount()
  const wallet = useWalletBalances().data?.usdc
  const cash = useRisexCash(address).data
  const unread = !!cash?.failed
  const risex = cash === undefined || unread ? undefined : usdcUnits(cash.free)
  const loaded = wallet !== undefined && cash !== undefined
  const used = !!address && faucetUsed.has(address.toLowerCase())
  function plan(raw: string): FundingPlan | string | undefined {
    const v = raw.trim()
    if (!loaded || !/^\d*\.?\d+$/.test(v) || (v.split('.')[1]?.length ?? 0) > USDC_DECIMALS) return undefined
    const a = parseUnits(v, USDC_DECIMALS)
    if (a === 0n) return undefined
    return fundingPlan(a, wallet!, risex, used)
  }
  /** One line for the amount field: where the USDC can come from. */
  const hint = !address
    ? undefined
    : !loaded
      ? 'Reading your balances…'
      : unread
        ? `Wallet ${fmtUsdc(wallet!)} USDC · could not read your RISEx balance, try again`
        : `Wallet ${fmtUsdc(wallet!)} · RISEx ${fmtUsdc(risex ?? 0n)} USDC${used ? '' : ' · faucet 1,000'}`
  /** The review line naming the source, and the button's verb. */
  function source(p: FundingPlan | string | undefined, submit: string): { review: ReviewLine[]; verb: string } {
    if (typeof p !== 'object') return { review: [], verb: submit }
    if (p.claim) return { review: [['USDC from', `RISEx faucet (1,000, no gas), then ${fmtUsdc(p.withdraw)} moved to your wallet`]], verb: `Get test USDC and ${submit.toLowerCase()}` }
    if (p.withdraw > 0n) return { review: [['USDC from', `${fmtUsdc(p.withdraw)} moved from your RISEx balance`]], verb: `Move from RISEx and ${submit.toLowerCase()}` }
    return { review: [['USDC from', 'Your wallet']], verb: submit }
  }
  return { address, wallet, risex, loaded, unread, hint, plan, source }
}
