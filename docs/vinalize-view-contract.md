# Vinalize public view contract

These functions are exposed by `gno.land/r/<deployer>/vinalize`. All integer token
amounts, heights and identifiers are decimal strings so JavaScript never loses
precision. Enum values are lowercase words.

Read with `@gnolang/gno-js-client`:

```ts
const provider = GnoJSONRPCProvider.create(rpcUrl);
const raw = await provider.evaluateExpression(realmPath, "GetMarketsJSON()");
const data = JSON.parse(raw);
```

Raw JSON-RPC equivalent: `GET /abci_query?path="vm/qeval"&data="<base64(pkgPath + '.' + expression)>"`.
The response payload is a base64 encoded quoted string; decode it and unquote once.

Collection reads are work-bounded. `GetMarketsJSON()` returns only the latest
100 markets. Activity reads return at most the requested limit and 50 records.
Leaderboard reads return at most the requested limit and 100 entries. A zero or
oversized limit uses the corresponding maximum.

## GetProtocolStatsJSON()

```json
{
  "totalVolumeUgnot": "1500000",
  "openMarkets": 2,
  "resolvedMarkets": 1,
  "totalBets": 7
}
```

These totals are materialized when markets, bets, and settlements change. They
do not require a full collection scan.

## GetMarketsJSON()

```json
{
  "markets": [
    {
      "id": "1",
      "question": "Will the target hold the threshold at settlement?",
      "creator": "g1...",
      "closeHeight": "123456",
      "yesPoolUgnot": "1000000",
      "noPoolUgnot": "500000",
      "totalPoolUgnot": "1500000",
      "status": "open",
      "outcome": "unresolved",
      "resolver": {
        "kind": "balance",
        "target": "g1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqf5",
        "targetAmount": "250000000000",
        "unit": "ugnot",
        "description": "At settlement on or after block 123456, resolves YES when g1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqf5 holds at least 250000 GNOT."
      },
      "activityCount": 3
    }
  ]
}
```

`status` is `open` or `resolved`. `outcome` is `unresolved`, `yes`, `no` or
`invalid`. Markets are ordered newest first, and the view
returns `{"markets":[]}` when empty. An `external_report` market adds
`"external":{"resolver":"gno.land/r/...","reported":"pending"}`, where
`reported` is `yes`, `no` or `pending`.

## Resolver kinds and units

`kind` is one of ten lowercase values. `targetAmount` is the threshold as a
decimal string counted in the emitted `unit`, and `description` is the realm's
own wording of the condition.

| `kind` | Deciding value | `unit` | `target` |
|---|---|---|---|
| `balance` | Native GNOT balance of `target` | `ugnot` | Canonical lowercase Bech32 `g1...` address |
| `wrapped_balance` | Wrapped GNOT balance of `target` | `wugnot` | Canonical lowercase Bech32 `g1...` address |
| `supply` | Total GNOT supply | `ugnot` | Empty string |
| `wrapped_supply` | Total wrapped GNOT supply | `wugnot` | Empty string |
| `gov_passes` | GovDAO proposal status; YES when accepted | `gov` | Proposal ID, decimal |
| `gov_denied` | GovDAO proposal status; YES when denied | `gov` | Proposal ID, decimal |
| `valset_count` | Active validator set size | `validators` | Empty string |
| `price_above` | Feed median price of `target` | `scaled` | Uppercase feed symbol such as `BTC` |
| `match_win` | Feed result for the match; YES when it equals the expected outcome | `outcome` | `matchid:outcome` |
| `external_report` | Report from the pinned resolver realm; YES on `yes`, NO on `no` | `report` | `gno.land/r/<account>[/<package>...]` |

`ugnot` counts six base units per GNOT, so `"250000000000"` means 250000 GNOT.
Wrapped GNOT has zero decimals, so a `wugnot` threshold is a raw whole token
count: `"1"` means one wrapped GNOT, not 1000000 base units. Clients must not
rescale a wrapped threshold. `scaled` prices use the feed's integer units: the
house relayer quotes cents, so `4459250` renders as $44,592.50.

For the numeric kinds (`balance`, `wrapped_balance`, `supply`, `wrapped_supply`,
`valset_count`, `price_above`) a market resolves YES when the deciding value is
at least `targetAmount`. `gov_passes`, `gov_denied`, `match_win` and
`external_report` ignore `targetAmount` (creation requires `0`) and settle from
the proposal status, feed result or report described above.

Settlement reads live execution state at the block where settlement runs,
which is on or after the market's `closeHeight`. It does not reconstruct the
state at the close block, so values that changed between close and settlement
affect the outcome.

A market that cannot resolve honestly refunds every bettor in full: a missing
or stale price reading, a GovDAO proposal that is open or missing, a feed result
that never arrived, or an external resolver that never reports all settle
`invalid`.

## GetMarketJSON(marketID uint64)

The same market object, or `null` when the identifier does not exist.

## GetActivityJSON(marketID uint64, limit uint64)

```json
{
  "activity": [
    {
      "id": "1",
      "marketId": "3",
      "bettor": "g1...",
      "side": "yes",
      "stakeUgnot": "1000000",
      "height": "1450000"
    }
  ]
}
```

Ordered newest first, capped at `limit` and at 50 records. A missing market
returns `{"activity":[]}`.

## GetPositionJSON(marketID uint64, account string)

```json
{
  "marketId": "3",
  "account": "g1...",
  "yesStakeUgnot": "1000000",
  "noStakeUgnot": "0",
  "claimed": false
}
```

Returns `null` when the account has no position. An invalid account string
returns `null`.

## GetLeaderboardJSON(limit uint64)

```json
{
  "entries": [
    { "rank": 1, "address": "g1...", "netUgnot": "2500000" }
  ]
}
```

Realized net result from claimed positions only. `netUgnot` is a signed decimal
string, so losses use a leading minus sign. Entries are sorted by net descending
and then address ascending, capped at `limit` and at 100 entries. `rank` is the
position within the returned page, starting at 1. Returns `{"entries":[]}` when
empty.

## GetAgentActivityJSON(agentAddress string, limit uint64)

```json
{
  "activity": [
    {
      "id": "5",
      "marketId": "3",
      "bettor": "g1...",
      "side": "no",
      "stakeUgnot": "1000000",
      "height": "1450010"
    }
  ]
}
```

Newest first, capped at `limit` and at 50. Used for public activity labels; the
realm holds no agent configuration and grants no special role. An invalid,
noncanonical, empty, or unknown address returns `{"activity":[]}`.

## Market writes through Adena

`func` values and arguments:

| Action | func | args | send |
|---|---|---|---|
| Create market | `CreateMarket` | `question, closeHeight, kind, target, targetAmount` | empty |
| Bet YES | `Bet` | `marketId, "true"` | `<ugnot>ugnot` |
| Bet NO | `Bet` | `marketId, "false"` | `<ugnot>ugnot` |
| Settle | `Settle` | `marketId` | empty |
| Claim | `Claim` | `marketId` | empty |

All arguments are strings. `kind` is one of the ten values above. `question` is
8 to 160 characters after trimming, and `closeHeight` must be in the future.
`target` and `targetAmount` follow the resolver table: `targetAmount` is a
positive threshold for the numeric kinds, `0` for `gov_passes`, `gov_denied`,
`match_win` and `external_report`, and between 1 and 1000 for `valset_count`.
A confirmed Adena response supplies a transaction hash. The interface treats
submission as successful only when the response is successful and contains a
valid hash, then refreshes the grid to read the new market identifier from chain
state.
