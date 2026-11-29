# Deployment provenance

The HookGateway implementation and three deployed example hooks match the executable runtime from source commit `e6a4bc5` after resolving immutables and excluding Solidity metadata. The imported gateway, RiskCapHook and DelegateCapHook also match at that level. The imported DailyLossHook has later changes. The StopLossHook example is available for local tests.

The [live HookGateway proxy](https://explorer.testnet.riselabs.xyz/address/0x8Ba76afF9DDae150a18e6a95363a41e30bCd53c7) holds RISEx role 14. The original deployment used Solidity source paths from its own checkout. The import preserves the current source layout.

The [testnet ledger](../deploy/testnet.json) records the original repository commit used for this import and the historical source comparison.
