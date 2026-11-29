# Dojima Hooks

Account contracts on RISEx can register rules for risk-adding orders. The gateway runs each account’s rules before routing and after immediate fills. The examples cover order size, daily loss, delegate limits and stop-loss triggers.

- [Live RISE testnet demo](https://dojima-testnet.vercel.app/#/labs/hooks)
- [Testnet addresses and deployment provenance](deploy/testnet.json)
- [Standalone screenshots](docs/showcase/README.md)
- [Dojima Finance](https://www.dojima-fi.xyz)

The design takes its before/after callbacks from [Uniswap v4 hooks](https://developers.uniswap.org/docs/protocols/v4/concepts/hooks) and places them at the perps account gateway.

## Run locally

Use Node 22 and Foundry.

```sh
git submodule update --init --recursive
npm ci
npm run dev
```

Open the URL Vite prints.

```sh
npm run typecheck
npm test
npm run build
(cd contracts && forge test -j 1 --compute-units-per-second 100)
```

## Design and testnet limits

Read the [contract design](contracts/src/hooks/README.md) and [testnet research](docs/research/hooks-limits-2026-11.md). This experiment is unaudited and uses test funds on RISE testnet (chain 11155931). A fresh gateway needs RISEx AccessManager role 14 before it can place orders. Reduce-only closes and cancels skip the hooks. Later fills of resting orders do not call after-hooks. The existing testnet proxies share a ProxyAdmin with other Dojima experiments.

[Deployment notes](docs/deployment.md) record where the running implementations differ from this source.
