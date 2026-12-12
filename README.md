# Vinalize

Vinalize is a prediction market on Gno.land where every market settles from trustless chain state or an on-chain data feed, with no oracle committee and no admin payouts.

> Zero-human resolution · create a market on any public realm

## Problem

- Prediction markets settle on a private oracle or an administrator's word, so bettors trust a committee instead of a rule.
- Off-chain prices and results enter through one signer who decides outcomes.
- On-chain conditions like balances, votes and validator counts resolve trustlessly, yet most platforms ignore them.
- Interfaces are built for humans only, so agents have no honest way in.

## Solution

Vinalize stores each market's settlement rule on chain at creation and evaluates it against live Gno.land state at settlement. A separate feed realm carries external data on chain: prices report the median across submitters and match results lock on first submission, so settlement reads public data, not an operator's word.

- Ten resolver kinds: GNOT and wrapped balance, native and wrapped supply, GovDAO accepted or denied, validator count, feed price, feed match result, and any public realm.
- The feed is a public pipe: any realm or dapp can import it and read the same data.
- Markets that cannot resolve honestly refund every bettor, and anyone can settle an eligible market.
- Payouts use checked integer math, and each bettor claims directly from the realm.

## Demo

- **Live app**: [vinalize.vercel.app](https://vinalize.vercel.app)
- **Any realm guide**: [vinalize.vercel.app/any-realm](https://vinalize.vercel.app/any-realm)
- **Portfolio history**: [vinalize.vercel.app/portfolio](https://vinalize.vercel.app/portfolio)
- **Blog**: [vinalize.vercel.app/blog](https://vinalize.vercel.app/blog), an on-chain blog realm with likes, comments and reposts
- **Agent entry points**: `/agent` for the paste prompt, `/agent.md` for the realm card, `/llms.txt` for the site index
- **Evidence**: 62 transactions settled 12 live markets across all ten resolver kinds. `node scripts/verify-deployment.mjs` refetches all 67 receipts by hash, compares the 34 published files byte for byte against this repo, and re-reads the settled markets through the realm views. Green at heights 1630828 and 1674663. Output: `deployment/verification.json`.

![The open board](./docs/vinalize-markets.png)

![One match, three options, and a bet slip](./docs/vinalize-fixture.png)

![The agent page](./docs/vinalize-agent.png)

## Public testnet

Vinalize runs on the Onyx testnet. The market realm is
`gno.land/r/g15m4r7j2udel0ayxnvg77e5gesqjvqs4rna8plc/vinalize` and the feed is
`gno.land/r/g15m4r7j2udel0ayxnvg77e5gesqjvqs4rna8plc/feed`.

- **Wallet**: add Onyx in Adena with RPC `https://rpc.onyx.testnets.gno.land:443` and chain id `onyx-1`, connect at [vinalize.vercel.app](https://vinalize.vercel.app), and take test GNOT from [faucet.gno.land](https://faucet.gno.land/) for gas and bets. The app offers Switch to Onyx.
- **Create a market**: press Create market, write the question, set the close time, then pick a door. Crypto price and Football match read the feed; On-chain fact covers GNOT and wrapped balance, supply, wrapped supply, validator count, and GovDAO pass or deny.
- **Any realm**: pick Any realm, paste a realm path, press Load realm, choose a getter and arguments, then set the comparison and expected value. The dialog writes the resolver and the `gnokey` publish command. Publish with your own key, press Resolver is live, and the market settles from that realm's report.
- **Agent entry points**: [vinalize.vercel.app/agent](https://vinalize.vercel.app/agent) holds the paste prompt, `/agent.md` is the realm card, and `/llms.txt` indexes the site. `agent/run.md` is the scoped-session procedure.
- **Verify the deployment**: `node scripts/verify-onyx.mjs` checks the public RPC network id and height. `node scripts/verify-deployment.mjs` refetches every recorded receipt by hash, compares the published files with this repo, and re-reads markets through the realm views. Output: `deployment/verification.json`.

## Tech Stack

| Layer | Technology | Role |
|---|---|---|
| Protocol | Gno v1.8.0 | Checked math package, market realm, feed realm |
| Chain state | `gno.land/p/nt/avl/v0` | Indexed markets, positions, activity, leaderboard |
| External data | Hyperliquid `allMids`, Polymarket slugs | Relayer sources for six prices and EPL/UCL results |
| Frontend | Next.js 15, React 19, Tailwind CSS | Market grid, trading, social layer |
| Wallet | Adena | Connection, network checks, signing |
| Chain client | `@gnolang/gno-js-client` 3.1.0 | Read-only realm queries |
| Relayer | TypeScript, tsx | Relays prices and results, simulate-only by default |
| Agent | TypeScript, gnomcp | Deterministic policy, one bet per run |
| Tests | Gno test, Vitest, Testing Library | Protocol, realm, web, agent, relayer coverage |

## Architecture

The pure package `p/vinalize` holds checked financial math. The realm `r/vinalize` owns markets, resolver evaluation, settlement, claims, and public views. The feed realm `r/feed` accepts prices and match results only from allowlisted submitters and reports the median across sources. The relayer signs with its own scoped key and broadcasts nothing unless told to. The browser reads views and writes through Adena. The agent runs behind a human-authorized session and holds no general key. `examples/vinalize-host` imports both realms and settles markets from another package.

```text
Adena -> r/vinalize CreateMarket / Bet / Claim
Relayer -> r/feed SubmitPrice -> r/vinalize reads at Settle
Agent -> scoped session -> one capped Bet -> r/vinalize
r/vinalize -> p/vinalize checked math
```

## Key Features

- Ten settlement rules, fixed at creation and written in plain language.
- Permissionless settle after the close block, from live chain state.
- Crypto levels and match results through the on-chain feed, with full refunds when it has no reading.
- One paste at `/agent` onboards an agent, with a machine card for reads, writes and caps.

## Quick Start

### Prerequisites

- Node 20+, pnpm 10 and npm
- Go 1.25.9 with Gno v1.8.0 tools (`gno`, `gnokey`, `gnodev`) for realm tests
- Adena for live transactions

### Setup

From an existing checkout:

```bash
(cd web && pnpm install)
(cd agent && pnpm install)
(cd relayer && npm install)
```

No env file is required. To aim the app elsewhere, copy the template:

```bash
cp web/.env.example web/.env.local
```

### Run

The pure package and counter realm run directly:

```bash
gno test ./p/vinalize ./examples/resolver-counter
```

The market and feed realms import `gno.land/r/gnoland/wugnot`, so they run through the pinned harness in `tests/gno`. Set `GNOROOT` to a Gno v1.8.0 checkout at commit `fc79041f4cd1a7b3ed4b316dc5ac14162eb78730` and point the replace directive in `tests/gno/go.mod` there; the harness verifies it.

```bash
GNOROOT=/path/to/gno GOPROXY=off go test -C tests/gno -mod=readonly -count=1 .
```

Run the web app:

```bash
cd web && pnpm run dev
```

It runs at `http://localhost:3000` against the realm in `deployment/onyx.json` with no env file needed. Set `NEXT_PUBLIC_REALM_PATH` to aim it elsewhere.

Run the relayer in its safe default: every submission is simulated, nothing is broadcast. Create its key first if needed:

```bash
gnokey add vinalize-relayer
cd relayer && RELAYER_PASSWORD_FILE=/path/to/pass npm start
```

Broadcasting needs `RELAYER_BROADCAST=yes` and a password file, reserved for an explicit release decision. Keep `RELAYER_POLL_SECONDS` short: the newest observation settles a price market.

Battle-test scripts for 20 generated wallets live in `scripts/testusers`.

Run the remaining checks:

```bash
pnpm --dir web lint
pnpm --dir web typecheck
pnpm --dir web exec vitest run
pnpm --dir web build
pnpm --dir agent exec vitest run
(cd relayer && npm test)
node scripts/verify-deployment.test.mjs
node scripts/probe-live.mjs
```

### Environment Variables

Web variables live in `web/.env.local`; relayer variables come from the environment.

| Variable | Description |
|---|---|
| `NEXT_PUBLIC_GNO_RPC_URL` | Onyx RPC endpoint (default) |
| `NEXT_PUBLIC_GNO_CHAIN_ID` | Chain id, default `onyx-1` |
| `NEXT_PUBLIC_REALM_PATH` | Market realm, default from `deployment/onyx.json` |
| `NEXT_PUBLIC_AGENT_ADDRESS` | Agent wallet for activity labels |
| `NEXT_PUBLIC_SITE_URL` | Canonical origin in the agent prompt |
| `NEXT_PUBLIC_GNOSCAN_BASE_URL` | Explorer base for transaction links |

Relayer:

| Variable | Description |
|---|---|
| `RELAYER_SYMBOLS` | Price symbols, default `BTC,ETH,SOL,XRP,DOGE,BNB` |
| `RELAYER_COMPETITIONS` | Fixture competitions, default `epl,ucl` |
| `RELAYER_BROADCAST` | `yes` enables broadcasting |
| `RELAYER_KEY_NAME` | Signing key in the local keyring (required to run) |
| `RELAYER_PASSWORD_FILE` | Key password file (required to run) |
| `RELAYER_GAS_WANTED` | Gas ceiling per submission |
| `RELAYER_GAS_FEE` | Fee per submission, default `30000ugnot` |
| `RELAYER_POLL_SECONDS` | Seconds between rounds |
| `RELAYER_ONCE` | `yes` runs one round and exits |
| `RELAYER_GNOKEY_CMD` | Command to reach `gnokey` elsewhere |
| `RELAYER_MATCH_LIMIT` | Finished fixtures per round |
| `RELAYER_RESULT_WINDOW_HOURS` | How recent a final fixture must be |

## License

MIT
