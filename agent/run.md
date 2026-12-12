# Vinalize agent: scoped-session operating procedure

This document is the exact procedure for one capped agent run against a deployed
Vinalize realm. It is an operating instruction only. The work that produced it
did not sign, broadcast, or create a session.

## Non-negotiable boundaries

- A human creates and authorizes the session locally. The agent never runs the
  `gnokey` authorization or revocation commands itself and never uses an
  unrestricted agent key.
- Credentials, keyring material, and gnomcp session files stay local. No
  mnemonic, private key, session token, or session file content may be printed
  to chat, logs, commits, or screenshots.
- The public agent address comes only from `NEXT_PUBLIC_AGENT_ADDRESS`. Do not
  substitute a master address, a signer address from a transaction, or a value
  read from chain state. An empty value disables agent labeling; it is not a
  reason to guess an address.
- At most one bet is broadcast per run. The pure policy in `policy.ts` and a
  successful simulation must both allow it. No retries with a larger amount,
  a different side, or a different identity.
- Reads are public; writes require the scoped session. The browser and this
  document hold no secrets.

## Prerequisites

1. `agent/mcp.json` registers gnomcp through WSL. Confirm the tool is reachable
   before any session work.
2. Confirm `NEXT_PUBLIC_GNO_RPC_URL`, `NEXT_PUBLIC_REALM_PATH`, and
   `NEXT_PUBLIC_AGENT_ADDRESS` are set from public configuration. The realm
   path must match the deployed path recorded in `deployment/onyx.json`.
3. Confirm the realm is live and its public JSON views parse. `node
   scripts/verify-onyx.mjs` and `node scripts/verify-deployment.mjs` provide
   read-only evidence. A failed verification stops the run.

## 1. Propose the scoped session

Call `gnomcp gno_session_propose` with `profile: "testnet"`,
`allow_paths: [NEXT_PUBLIC_REALM_PATH]`, `allow_run: false`,
`spend_limit: "50000000ugnot"`, and `expires_in: "1h"`. Use the actual deployed
realm path, never a placeholder.

The tool returns a `gnokey maketx session create` command. Give that command to
the human to run in their own terminal. Do not execute it, do not echo its
output, and do not copy any generated session file into the repo.

Verify with `gnomcp gno_auth_status` that the `session` identity is authorized
for exactly the proposed path and spend limit. Record only the public master
address from `NEXT_PUBLIC_AGENT_ADDRESS` and the expiry. If status does not
match, stop and revoke.

## 2. Read verifiable state

- `gnomcp gno_eval` for `GetMarketsJSON()` and `GetProtocolStatsJSON()` on the
  deployed realm.
- Read the resolver `kind` from each market view before any policy work. Only
  `balance` markets are in scope for a run. Ignore every market whose `kind`
  is not exactly `balance`, including `wrapped_balance`, `supply`, and
  `wrapped_supply`. Their deciding value is a wrapped token balance or a total
  supply, which this run does not observe, so a balance read says nothing about
  how they settle. Do not query wrapped token balances or supply values for an
  ignored market.
- For each remaining `balance` market, query the configured RPC with the
  read-only ABCI path `bank/balances/<targetAddress>` and empty `data`. Decode
  the base64 response and parse the `ugnot` coin from the returned coin string.
  Reject malformed, duplicate, negative, fractional, or oversized responses.
  The ordinary account query is not a substitute because it does not expose
  every denomination.
- Read `closeHeight`, pools, implied odds, resolver target, and threshold from
  the same market view; never invent them. Treat the balance read and market
  read as separate latest-state observations, not as a historical proof.
- `gnomcp gno_render` the selected market route to confirm the displayed
  settlement condition matches the evaluated expression.

Build a `Candidate` with `resolverKind: "balance"`, bigint amounts for
`marketId`, `closeHeight`, `currentHeight`, `actual`, `target`, `stakeUgnot`,
and `remainingBudget`, plus integer `yesBps` and `noBps`. `stakeUgnot` is the
chosen capped amount; `remainingBudget` is the session spend limit minus
amounts already spent. `resolverKind` has the literal type `"balance"` in
`policy.ts`, so no other kind can be supplied without a deliberate cast, and
`validateCandidate` rejects any other kind at runtime regardless of how the
value was built.

## 3. Decide and log the public rationale

Run `selectBet(candidate)` from `policy.ts`. A `null` result ends the run with
no broadcast attempt. For an allowed bet, log only: market ID, actual value,
target, YES/NO bps, selected side, amount, and remaining budget. Never log
session material or credentials.

## 4. Simulate

Call `gnomcp gno_call` with `simulate: true`, `identity: "session"`, function
`Bet`, arguments `[marketId, "true"]` for YES or `[marketId, "false"]` for NO,
and `send` set to `${amount}ugnot` from the policy result. Confirm the
simulation succeeds and the returned signer is the scoped session identity. If
it fails or reports a different signer, stop; do not broadcast.

## 5. Broadcast one capped bet

Repeat the same call with `simulate: false` exactly once. Confirm the signer is
the scoped session and record the transaction hash. Do not change the amount,
side, market, or identity after simulation.

## 6. Verify

After confirmation, `gno_eval` `GetMarketJSON(marketId)`,
`GetPositionJSON(marketId, NEXT_PUBLIC_AGENT_ADDRESS)`, and
`GetAgentActivityJSON(NEXT_PUBLIC_AGENT_ADDRESS, 10)`. Confirm the pool moved by
the bet amount, the position reflects the selected side, and the activity entry
is labeled with the public agent address from configuration. Any mismatch is a
failure to report, not a reason to place a second bet.

## 7. Revoke

Call `gnomcp gno_session_revoke`. Give the human the generated `gnokey`
revocation command to run locally. Confirm with `gno_auth_status` that the
session is no longer authorized. Record the revocation evidence and the bet
hash. Keep all session files and key material local; they are never part of a
deliverable.

## Stop conditions

Stop immediately and revoke if the session is not scoped to the exact realm,
the spend limit is larger than intended, reads fail validation, the policy
rejects the candidate, simulation disagrees with policy, the signer is not the
session, or verification does not match. Report unverified steps plainly;
never simulate a signed transaction or fabricate a hash.
