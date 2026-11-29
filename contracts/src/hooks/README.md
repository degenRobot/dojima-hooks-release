# Hooks for RISEx accounts

`HookGateway` holds RISEx's order role (AccessManager role 14), so it is the relayer. An account registers hook contracts with it; for every order that can add risk the gateway runs, in one transaction:

```
caller ──> HookGateway.placeOrder(account, orderWord, hookData[])
             │ account.isTrader(caller)?            (owner or operator)
             │ hook[0..n].beforeOrder(ctx, data)    may revert
             │ approve the permit digest for `account` (transient)
             │ router.placePerpsOrder(ERC-1271 permit, signer = account)
             │     └─ RISEx Authorization → account.isValidSignature → gateway.approvedDigest(account)
             │ clear the approval
             │ hook[0..n].afterOrder(ctx, orderId, sizeBefore, sizeAfter, data)   may revert, undoing the fill
```

Reduce-only orders and cancels call no hooks, and the gateway checks a reduce-only order did not grow the position, so no hook can stop a close. `afterOrder` sees taker fills only; a resting order that fills later does not come back through the gateway.

`GatewaySubAccount` trades only through the gateway: no ECDSA key, no session keys, no PermitSingle budget, and `isValidSignature` is valid only for the digest the gateway approved for it during its own router call.

Examples in `examples/`: `RiskCapHook` (order notional before, traded-market leverage after), `DailyLossHook` (funded-account daily loss limit with optional transfer adjustments), `DelegateCapHook` (an operator trades within expiry, markets, per-order and cumulative caps), and `StopLossHook` (a stop price for one side of one market, and an equity floor; `checkStop` is a read, and acting on it needs the owner or an existing operator). `StopLossHook` is written and tested but not deployed, and the deployed `DailyLossHook` predates `recordTransfer` and is not upgradeable.

Tests: `forge test --match-path 'test/hooks/*' -j 1` on a RISE testnet fork; role 14 is granted there by writing AccessManager storage. Deploy: `script/hooks/DeployHooksTestnet.s.sol`. Capability and limit reference: [`docs/research/hooks-limits-2026-11.md`](../../../docs/research/hooks-limits-2026-11.md).
