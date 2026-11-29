# What Hooks Can and Cannot Do on RISEx Today

**Date:** 15 November 2026 · **Network:** RISE Testnet (`11155931`) & RISE Mainnet architecture · **Contracts:** [`contracts/src/hooks/`](../../contracts/src/hooks/)

---

## 1. Live Testnet Verification (15 November 2026)

Re-verified on RISE testnet at block `59,665,720`:

| Component | Address | Live State |
|---|---|---|
| `HookGateway` (Proxy 3) | `0x8Ba76afF9DDae150a18e6a95363a41e30bCd53c7` | Holds `AccessManager` role `14` (`ORDER_ROLE`) with `0` delay (`hasRole(14, proxy) = (true, 0)`) |
| `GatewaySubAccount` (Demo) | `0x10f2315dAe51C540837dd8894098a18e5b74e86D` | Equity `$997.03` (`$996.83`–`$997.03` floating with `0.001459 BTC` long); owner `0x8E2f…ABAb` |
| Active Hooks on Demo Account | `hooksOf(demo)` | `[DelegateCapHook, RiskCapHook, DailyLossHook]` |
| `RiskCapHook` | `0xb805bBB1F83EeEDF071ab4Ec059462485872b185` | `$1,000` max order notional · `3.0×` (`30,000 bps`) max post-fill market leverage |
| `DailyLossHook` | `0xfAa095d6385e7209C5fe68b3148468157db86254` | `$50` daily loss limit. The day's starting equity is taken at the first order or `checkpoint` of each UTC day. This deployment predates `recordTransfer` and is not upgradeable |
| `DelegateCapHook` | `0x317920df6C3822aFebd06C00777F0b6F3d53F7a2` | Per-operator expiry, market bitmask, per-order cap, and cumulative notional budget |
| `StopLossHook` | Not deployed | Written and tested on a testnet fork only. It is not in `DeployHooksTestnet.s.sol` or the addresses file |

Live on-chain transactions proven on RISE testnet:
- **Allowed trade (`0.1 ETH` buy):** [`0xa1c4c1c3…fbe0e49`](https://explorer.testnet.riselabs.xyz/tx/0xa1c4c1c3c612047acccdec4c84e9804a7e237887b22cac424c4b3b427fbe0e49) — ran all three hooks, filled `0.6 bp` over mark.
- **Refused trade (`0.6 ETH` buy ≈ `$1,171`):** [`0xcf0c5d24…905cb18`](https://explorer.testnet.riselabs.xyz/tx/0xcf0c5d24143899a8cb5be1f35f6645c850e4d9ebbc5d7eecd4b9fbce2905cb18) — reverted on chain in `RiskCapHook.beforeOrder` with `OrderTooLarge(1170.78e18, 1000e18)`.
- **Unconditional close (`0.1 ETH` reduce-only sell):** [`0xeba029c1…5c80231`](https://explorer.testnet.riselabs.xyz/tx/0xeba029c156e32533a4e78c8797172e861def4d232278420b61d9ecef35c80231) — bypassed all hooks and flattened the ETH position.

---

## 2. What Hooks Can Do Today on RISEx (With Role 14)

When `HookGateway` holds `ORDER_ROLE` (role 14) with `0` execution delay, every risk-adding order for a `GatewaySubAccount` executes in a single atomic transaction:

```text
caller ──> HookGateway.placeOrder(account, orderWord, hookData[])
             ├─ 1. account.isTrader(caller)               (owner or authorised operator)
             ├─ 2. hook[0..n].beforeOrder(ctx, data)      (pre-trade checks; may revert)
             ├─ 3. tstore(APPROVED_SLOT, witnessDigest)   (transient ERC-1271 approval)
             ├─ 4. router.placePerpsOrder(permit1271)     (synchronous taker matching on RISEx)
             ├─ 5. tstore(APPROVED_SLOT, 0)               (clear approval immediately)
             └─ 6. hook[0..n].afterOrder(ctx, ..., sizeBefore, sizeAfter, data)
                                                          (post-fill checks; revert undoes fill)
```

1. **Pre-trade order & delegation bounds (`beforeOrder`):**
   - Cap single-order worst-case notional (`RiskCapHook.OrderTooLarge`).
   - Enforce scoped operator delegation: expiry timestamp, allowed market bitmask, per-order notional cap, and cumulative notional budget (`DelegateCapHook`).
   - Enforce account drawdown / daily loss lockouts before new orders are routed (`DailyLossHook.DailyLossReached`).
   - Not deployed yet: a stop price for one side of one market, and an account equity floor (`StopLossHook.StopLossTriggered`, `StopLossHook.EquityFloorBreached`). The contract is written and passes fork tests.
2. **Synchronous post-fill invariants on taker orders (`afterOrder`):**
   - Because RISEx settles taker fills synchronously inside `router.placePerpsOrder`, `afterOrder` reads the real `sizeAfter` and post-fill `getAccountEquity(account)` (including taker fees and spread crossed).
   - If a fill pushes market leverage past `maxLeverageBps` (`RiskCapHook.LeverageTooHigh`) or pushes daily loss past `maxDailyLoss` (`DailyLossHook.DailyLossReached`), `afterOrder` reverts and **atomically undoes the RISEx fill**.
3. **Unconditional exit & recovery guarantees:**
   - `reduceOnly` orders and `cancelOrder` skip all hooks at the gateway (`HookGateway` verifies `ReduceOnlyAddedRisk` so a reduce-only order can never increase position size).
   - `setHooks` never invokes hooks, so a buggy, gas-exhausting, or permanently reverting hook can never trap an open position or prevent its own removal.

---

## 3. What Hooks Cannot Do on RISEx Today (and Why)

| # | Limitation | Root Cause in RISEx Architecture | Practical Workaround / Design Implication |
|---|---|---|---|
| **1** | **No hosted REST API path** | RISEx's reference documents `permit.signature` as 64 or 65 bytes, so the hosted API (`POST /v1/orders/place`) will probably refuse the account's ERC-1271 (`0x09`) envelope. | Hooked accounts trade on chain via `HookGateway.placeOrder`, with a browser local key or a relayer. Open ask to RISE: accept ERC-1271 on the API. |
| **2** | **No `afterOrder` on resting orders that fill later** | A resting order that fills in a later block, when another trader's order matches it, does not come back through `HookGateway`. `afterOrder` sees taker fills only. | Hooks see `sizeBefore == sizeAfter` when a post-only or GTC order rests. A hook that needs a post-fill check must require IOC/FOK orders or bound worst-case exposure in `beforeOrder`. |
| **3** | **No hook on RISEx liquidations or ADL** | RISEx liquidates and deleverages accounts in its own contracts, without going through `HookGateway`. | Hooks govern orders the owner or an operator sends. Near maintenance margin, RISEx's own liquidation applies. An operator could close earlier with a reduce-only order. |
| **4** | **No stop that runs by itself** | Contracts do not run when the oracle price moves. A hook runs only when a transaction calls `HookGateway`. | `StopLossHook` (not deployed) refuses new risk on the stop's side once mark crosses the stop, or while equity is below the floor. `checkStop(account, marketId)` is a read and acts on nothing. A keeper must already be the account's owner or an operator to send the reduce-only close. |
| **5** | **Transfers move raw equity** | `DailyLossHook` measures loss as the day's starting equity minus current equity, so a withdrawal counts as loss and a deposit hides loss. | `DailyLossHook.recordTransfer` lets the owner correct the starting equity after a transfer. It exists only in the code: the deployed `DailyLossHook` predates it and is not upgradeable, so it needs a redeploy. |
| **6** | **Mainnet deployment depends on RISE Role 14 & gateway hardening** | Mainnet `Router.placePerpsOrder` requires `AccessManager` role `14` with `0` execution delay (a non-zero delay reverts `AccessManagerNotScheduled`). | Before mainnet: (a) obtain role `14` (`delay = 0`) from RISE for `HookGateway`, (b) lock or pin `HookGateway` upgrades, and (c) bound operator reduce-only slippage. |
