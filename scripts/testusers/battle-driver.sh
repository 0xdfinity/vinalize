#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")/../.."

# Twenty funded wallets against the live board: nine markets, one per resolver
# kind the battle wallet can create, then bets from nineteen wallets on both
# sides, settlement once the close heights on the board pass, then claims.
#
# Every create bills the caller for the storage it adds, at 100ugnot per byte on
# Onyx, so the creating wallet needs a few ugnot more than its gas fees.
#
# Targets come from the chain, never from a plan. The release lifecycle already
# owns the earliest market ids, and CreateMarket rejects a close height at or
# below the current block, so ids are keyed by resolver kind and each market is
# settled against the deadline read back from the board.
#
# Dry mode simulates the creations only. A bet or a settlement needs its market
# on chain, so the dry pass prints those as a plan instead of simulating calls
# against markets that do not exist yet.

REALM_PATH="${TEST_USERS_REALM_PATH:-gno.land/r/g15m4r7j2udel0ayxnvg77e5gesqjvqs4rna8plc/vinalize}"
REMOTE="${TEST_USERS_REMOTE:-https://rpc.onyx.testnets.gno.land:443}"
CHAIN_ID="${TEST_USERS_CHAIN_ID:-onyx-1}"
CONFIG="${TEST_USERS_CONFIG:-deployment/onyx.json}"
MODE="${TEST_USERS_MODE:-dry}"
PHASE="${TEST_USERS_PHASE:-all}"
CLOSE_OFFSET="${TEST_USERS_CLOSE_OFFSET:-120}"
GAS="${TEST_USERS_GAS:-70000000}"
FEE="${TEST_USERS_FEE:-70000}"
GOV_PROPOSAL="${GOV_PROPOSAL:-4}"
PRICE_SYMBOL="${PRICE_SYMBOL:-BTC}"
PRICE_THRESHOLD="${PRICE_THRESHOLD:-3500000}"
MATCH_TARGET="${MATCH_TARGET:-epl-tot-ful-2026-12-03:home}"
LOG_DIR="scripts/testusers/battle"
STATE_FILE="${LOG_DIR}/board-state.tsv"
BETS_FILE="${LOG_DIR}/bets.tsv"
GNOKEY_BIN="${GNOKEY_BIN:-gnokey}"
# A bet broadcast at the edge of the close height can lose the race to the block
# producer, so a market counts as playable only while it has room left.
PLAY_MARGIN_BLOCKS="${TEST_USERS_PLAY_MARGIN_BLOCKS:-12}"

if [[ "$MODE" != "dry" && "$MODE" != "broadcast" ]]; then
  echo "TEST_USERS_MODE must be dry or broadcast" >&2
  exit 2
fi
if [[ "$MODE" == "broadcast" && "${TEST_USERS_BROADCAST:-}" != "yes" ]]; then
  echo "broadcast additionally requires TEST_USERS_BROADCAST=yes" >&2
  exit 2
fi

PASSWORD_FILE="${TEST_USERS_PASSWORD_FILE:?set TEST_USERS_PASSWORD_FILE for the test wallets}"
if [[ ! -r "$PASSWORD_FILE" ]]; then
  echo "cannot read TEST_USERS_PASSWORD_FILE: ${PASSWORD_FILE}" >&2
  exit 2
fi
PASSWORD="$(tr -d '\r' < "$PASSWORD_FILE")"

mkdir -p "$LOG_DIR"

SIMULATE="only"
BROADCAST_FLAG=()
if [[ "$MODE" == "broadcast" ]]; then
  SIMULATE="test"
  BROADCAST_FLAG=(-broadcast)
fi

# gnokey lists a key as "0. name (local) - addr: g1... pub: ...", so the name is
# the second field and the address the sixth.
mapfile -t WALLET_PAIRS < <("$GNOKEY_BIN" list --remote "" | awk '/\(local\)/ && $2 ~ /^testuser[0-9]+$/ {print $2, $6}')
if [[ "${#WALLET_PAIRS[@]}" -lt 20 ]]; then
  echo "expected 20 test wallets in the keyring, found ${#WALLET_PAIRS[@]}" >&2
  exit 2
fi
KEYS=()
ADDRS=()
for pair in "${WALLET_PAIRS[@]}"; do
  KEYS+=("${pair%% *}")
  ADDRS+=("${pair##* }")
done

KINDS=(balance wrapped_balance supply wrapped_supply gov_passes gov_denied valset_count price_above match_win)
QUESTIONS=(
  "Will testuser02 hold at least 1 GNOT at settlement?"
  "Will testuser02 hold at least 1 wrapped GNOT at settlement?"
  "Will total GNOT supply stay above 1 GNOT at settlement?"
  "Will total wrapped GNOT supply stay above 1 unit at settlement?"
  "Will GovDAO proposal #${GOV_PROPOSAL} show as accepted at settlement?"
  "Will GovDAO proposal #${GOV_PROPOSAL} show as denied at settlement?"
  "Will the chain have at least one active validator at settlement?"
  "Will the ${PRICE_SYMBOL} feed price be at least $(( PRICE_THRESHOLD / 100 )) dollars at settlement?"
  "Will the feed show ${MATCH_TARGET%%:*} as a home win at settlement?"
)
TARGETS=(
  "${ADDRS[1]}"
  "${ADDRS[1]}"
  ""
  ""
  "${GOV_PROPOSAL}"
  "${GOV_PROPOSAL}"
  ""
  "${PRICE_SYMBOL}"
  "${MATCH_TARGET}"
)
THRESHOLDS=(1 1 1 1 0 0 1 "${PRICE_THRESHOLD}" 0)

# kind, wallet, side, stake. Every market gets both branches and the stakes
# differ, so a settled board has real winners and losers on it.
BET_PLAN=(
  "balance|testuser02|true|300000"
  "balance|testuser03|false|200000"
  "balance|testuser04|false|100000"
  "balance|testuser17|true|120000"
  "wrapped_balance|testuser05|true|250000"
  "wrapped_balance|testuser06|false|250000"
  "supply|testuser07|true|500000"
  "supply|testuser08|false|200000"
  "supply|testuser18|false|180000"
  "wrapped_supply|testuser09|true|150000"
  "wrapped_supply|testuser10|false|450000"
  "wrapped_supply|testuser20|true|170000"
  "gov_passes|testuser11|true|200000"
  "gov_passes|testuser12|false|300000"
  "gov_denied|testuser02|false|200000"
  "gov_denied|testuser13|true|100000"
  "valset_count|testuser03|true|400000"
  "valset_count|testuser14|false|100000"
  "valset_count|testuser19|false|160000"
  "price_above|testuser04|true|200000"
  "price_above|testuser15|false|200000"
  "match_win|testuser05|false|300000"
  "match_win|testuser16|true|200000"
)

height() {
  local attempt value
  for attempt in 1 2 3 4 5; do
    value="$(curl -fsS --max-time 20 "${REMOTE}/status" | tr -d '\r' \
      | sed -n 's/.*"latest_block_height":[[:space:]]*"\([0-9][0-9]*\)".*/\1/p')" || value=""
    if [[ "$value" =~ ^[0-9]+$ ]]; then
      printf '%s\n' "$value"
      return 0
    fi
    sleep 3
  done
  echo "cannot read chain height" >&2
  return 1
}

# The reader retries on its own. A second chance here keeps a momentary drop
# from ending the run, and a board that stays unreadable stops the run rather
# than signing bets against a state nobody has seen.
refresh_board() {
  if node scripts/testusers/board-state.mjs "$CONFIG" "${ADDRS[0]}" > "$STATE_FILE"; then
    return 0
  fi
  sleep 10
  if node scripts/testusers/board-state.mjs "$CONFIG" "${ADDRS[0]}" > "$STATE_FILE"; then
    return 0
  fi
  echo "cannot read the board; no transaction is signed against an unknown state" >&2
  return 1
}

# The realm refuses a bet once the chain reaches the close height, so a market
# left open by an earlier pass is often unbettable. Playable means the deadline
# is still ahead with room for the transaction to land.
playable_id_for_kind() {
  local now
  now="$(awk -F'\t' '$1 == "height" { print $2; exit }' "$STATE_FILE")"
  awk -F'\t' -v kind="$1" -v min="$(( now + PLAY_MARGIN_BLOCKS ))" \
    '$1 == "open" && $4 == kind && $3 + 0 >= min { print $2; exit }' "$STATE_FILE"
}

open_count() {
  awk -F'\t' '$1 == "open" { n += 1 } END { print n + 0 }' "$STATE_FILE"
}

tx() {
  local label="$1" key="$2" func="$3" send="$4"
  shift 4
  local arg
  local -a argv=() send_flag=()
  for arg in "$@"; do
    argv+=(-args "$arg")
  done
  if [[ "$send" != "0" ]]; then
    send_flag=(-send "${send}ugnot")
  fi
  echo
  echo "=== ${label} (${MODE}, send ${send}) ==="
  # Redirect instead of piping: a pipe would report tee's status rather than
  # gnokey's, and a rejected transaction has to show up as a failure.
  if printf '%s\n' "$PASSWORD" | "$GNOKEY_BIN" maketx call \
    -pkgpath "$REALM_PATH" \
    -func "$func" \
    "${send_flag[@]}" \
    -remote "$REMOTE" \
    -chainid "$CHAIN_ID" \
    -gas-wanted "$GAS" \
    -gas-fee "${FEE}ugnot" \
    "${BROADCAST_FLAG[@]}" \
    -simulate "$SIMULATE" \
    -insecure-password-stdin=true \
    "${argv[@]}" \
    "$key" > "${LOG_DIR}/${label}.log" 2>&1; then
    sed -n \
      -e 's/^GAS USED:[[:space:]]*\([0-9][0-9]*\).*/used gas \1/p' \
      -e 's/^STORAGE FEE:[[:space:]]*\([0-9][0-9]*\)ugnot.*/storage fee \1ugnot/p' \
      -e 's/^TX HASH:[[:space:]]*\([A-Za-z0-9+/][A-Za-z0-9+/=]*\).*/tx \1/p' \
      "${LOG_DIR}/${label}.log"
    echo "result ${label}: ok"
  else
    echo "result ${label}: FAILED $(tr '\n' ' ' < "${LOG_DIR}/${label}.log" | head -c 200)"
    return 1
  fi
}

phase_enabled() {
  [[ "$PHASE" == "all" || "$PHASE" == "$1" ]]
}

refresh_board
HEIGHT="$(awk -F'\t' '$1 == "height" { print $2; exit }' "$STATE_FILE")"
NEXT_ID="$(awk -F'\t' '$1 == "next_market_id" { print $2; exit }' "$STATE_FILE")"
# A deadline an earlier pass left behind is often already past, and the chain
# refuses a create that closes in the past, so new markets are always keyed to a
# future block and the settle phase waits on the deadlines the board reports.
CLOSE=$(( HEIGHT + CLOSE_OFFSET ))
echo "Chain height ${HEIGHT}, next market id ${NEXT_ID}, close height ${CLOSE} (${MODE})"

if phase_enabled create; then
  pending=0
  planned="$NEXT_ID"
  for index in "${!KINDS[@]}"; do
    kind="${KINDS[$index]}"
    playable="$(playable_id_for_kind "$kind")"
    if [[ -n "$playable" ]]; then
      echo "have ${kind}: market ${playable} is still open for play"
      continue
    fi
    if [[ "$MODE" == "dry" ]]; then
      # Nothing is signed in dry mode, so the ids the run would produce are the
      # plan; the realm cannot be asked about markets that do not exist.
      echo "plan create-${kind}: market ${planned}"
      planned=$(( planned + 1 ))
    fi
    pending=$(( pending + 1 ))
    tx "create-${kind}" testuser01 CreateMarket 0 \
      "${QUESTIONS[$index]}" "$CLOSE" "$kind" "${TARGETS[$index]}" "${THRESHOLDS[$index]}" || true
  done
  if [[ "$MODE" == "broadcast" && "$pending" -gt 0 ]]; then
    for _ in 1 2 3 4 5 6 7 8; do
      # This loop only counts what has landed; a drop here is retried by the
      # next pass rather than ending the run before the bets.
      refresh_board || true
      [[ "$(open_count)" -ge "${#KINDS[@]}" ]] && break
      sleep 5
    done
    echo "Board holds $(open_count) open battle markets after ${pending} creations."
  fi
fi

if phase_enabled bet; then
  if [[ "$MODE" == "dry" ]]; then
    for row in "${BET_PLAN[@]}"; do
      IFS='|' read -r kind key side amount <<< "$row"
      echo "plan bet-${kind}-${key}-${side}: Bet ${side} for ${amount}ugnot as ${key}"
    done
  else
    refresh_board
    for row in "${BET_PLAN[@]}"; do
      IFS='|' read -r kind key side amount <<< "$row"
      market="$(playable_id_for_kind "$kind")"
      if [[ -z "$market" ]]; then
        echo "skip bet-${kind}-${key}-${side}: no ${kind} market still open for play"
        continue
      fi
      # Claims work from this ledger: a bet that lands is a position at that id,
      # whatever the board looked like when the plan was written.
      if tx "bet-${kind}-${key}-${side}" "$key" Bet "$amount" "$market" "$side"; then
        printf '%s\t%s\t%s\t%s\n' "$market" "$key" "$side" "$amount" >> "$BETS_FILE"
      fi
    done
  fi
fi

if phase_enabled settle; then
  if [[ "$MODE" == "dry" ]]; then
    for index in "${!KINDS[@]}"; do
      echo "plan settle-${KINDS[$index]}: Settle once height passes ${CLOSE}"
    done
  else
    # One pass should clear the whole board, so the wait targets the furthest
    # deadline among the open markets instead of the first one to come due.
    refresh_board
    TARGET="$(awk -F'\t' '$1 == "open" { if ($3 + 0 > max) max = $3 + 0 } END { print max + 0 }' "$STATE_FILE")"
    echo "Waiting for block ${TARGET}"
    while true; do
      current="$(height)"
      [[ "$current" -ge "$TARGET" ]] && break
      sleep 5
    done
    echo "Chain height ${current}, close height ${TARGET} passed."
    refresh_board
    while IFS=$'\t' read -r _ market close kind; do
      [[ -n "$market" ]] || continue
      # A market a later pass left open with a further deadline is not settleable
      # yet, so the wait only clears the markets whose own height has passed.
      if [[ "$close" -gt "$current" ]]; then
        echo "skip settle-${kind}: market ${market} closes at ${close}, height is ${current}"
        continue
      fi
      tx "settle-${market}-${kind}" testuser01 Settle 0 "$market" || true
    done < <(awk -F'\t' '$1 == "open" { print }' "$STATE_FILE")
  fi
fi

if phase_enabled claim; then
  if [[ "$MODE" == "dry" ]]; then
    for row in "${BET_PLAN[@]}"; do
      IFS='|' read -r kind key side _ <<< "$row"
      echo "plan claim-${kind}-${key}: Claim as ${key}"
    done
  else
    refresh_board
    if [[ ! -s "$BETS_FILE" ]]; then
      echo "skip claim: no bet has landed, so there is nothing to claim"
    else
      # One claim per recorded position, deduplicated so a rerun does not sign
      # the same claim twice against a market that already paid it out.
      while IFS=$'\t' read -r market key _ _; do
        tx "claim-${market}-${key}" "$key" Claim 0 "$market" || true
      done < <(sort -u "$BETS_FILE")
    fi
  fi
fi

unset PASSWORD

echo
echo "Battle scenarios complete (${MODE}). Logs: ${LOG_DIR}/"
