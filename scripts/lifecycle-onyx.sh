#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")/.."

ADDRESS="g15m4r7j2udel0ayxnvg77e5gesqjvqs4rna8plc"
REMOTE="https://rpc.onyx.testnets.gno.land:443"
CHAIN_ID="onyx-1"
KEY="vinalize-deployer"
# A detached run does not inherit an interactive shell PATH, so the binary is
# named rather than assumed reachable.
GNOKEY_BIN="${GNOKEY_BIN:-gnokey}"
REALM_PATH="gno.land/r/${ADDRESS}/vinalize"
WRAPPED_GNOT_PATH="gno.land/r/gnoland/wugnot"
LEGACY_COUNTER_PATH="gno.land/r/g1pymrz428hx9fwat04ahwxe9y9hlvetjw7y0p2t/verdict_counter"
RESOLVER_COUNTER_PATH="gno.land/r/${ADDRESS}/resolver_counter"
STAKE="1000000ugnot"
CLOSE_OFFSET="${CLOSE_OFFSET:-120}"
LOG_DIR="deployment/broadcast"
LOG_FILE="${LOG_DIR}/lifecycle-vinalize.log"
# One line per broadcast transaction: name, height, hash. A run that dies
# halfway, to a dropped network or anything else, restarts from this journal
# instead of replaying transactions that are already on chain.
JOURNAL="${LOG_DIR}/lifecycle-journal.tsv"

# DRY_RUN=1 prints every transaction the run would broadcast and signs none,
# so the full plan can be reviewed before anyone authorizes a live run.
DRY_RUN="${DRY_RUN:-0}"

mkdir -p "$LOG_DIR"
if [[ "$DRY_RUN" == "1" || ! -s "$JOURNAL" ]]; then
  : > "$LOG_FILE"
else
  echo "Resuming: $(wc -l < "$JOURNAL") transactions already recorded in ${JOURNAL}" | tee -a "$LOG_FILE"
fi

done_already() {
  local name="$1"
  [[ -s "$JOURNAL" ]] || return 1
  awk -F'\t' -v want="$name" '$1 == want { found = 1 } END { exit found ? 0 : 1 }' "$JOURNAL"
}

# A transaction that landed but never reached the journal would shift every
# market id on a replay, so a resumed run compares recorded creations against
# the realm before it signs anything else.
resume_guard() {
  local planned live out attempt close
  planned="$(awk -F'\t' '$1 ~ /^Create market/ { n += 1 } END { print n + 0 }' "$JOURNAL" 2>/dev/null)"
  planned="${planned:-0}"
  live=""
  RESUMED_CLOSE=""
  # gnokey prints a realm string view with escaped quotes, so the count keys on
  # a field name that survives the escaping, and an unreadable view is retried
  # rather than read as an empty board.
  for attempt in 1 2 3; do
    out="$("$GNOKEY_BIN" -remote "$REMOTE" query "vm/qeval" -data "${REALM_PATH}.GetMarketsJSON()" 2>&1)" || out=""
    if [[ "$out" == *"markets"* ]]; then
      live="$(printf '%s' "$out" | grep -o 'closeHeight' | wc -l | tr -d ' ')"
      # The earliest close height is what the settle pass must wait for; every
      # market in a run shares one height, and a stray later one must not hold
      # the whole run hostage.
      close="$(printf '%s' "$out" | grep -o 'closeHeight[^,]*' | grep -o '[0-9][0-9]*' | sort -n | head -1)"
      if [[ "$close" =~ ^[0-9]+$ ]]; then
        RESUMED_CLOSE="$close"
      fi
      break
    fi
    echo "live market count read ${attempt} failed, retrying" | tee -a "$LOG_FILE" >&2
    sleep 5
  done
  if [[ ! "$live" =~ ^[0-9]+$ ]]; then
    echo "resume guard cannot read the live market count" >&2
    return 1
  fi
  if [[ "$live" -ne "$planned" ]]; then
    echo "realm holds ${live} markets but the journal records ${planned}, refusing to replay" >&2
    return 1
  fi
  echo "Resume guard passed: ${live} markets on chain match the journal" | tee -a "$LOG_FILE"
}

# Market identifiers are assigned in creation order, so this run is only
# deterministic on a realm that holds no markets yet. Abort before any
# credential is read when the realm is missing or already in use. A resumed run
# has markets by definition, so the journal is what proves the ordering.
if [[ ! -s "$JOURNAL" ]]; then
  echo "Checking ${REALM_PATH} has no markets" | tee -a "$LOG_FILE"
  node scripts/assert-empty-realm.mjs "$REALM_PATH" "$REMOTE" | tee -a "$LOG_FILE"
else
  echo "Skipping the empty realm check because this run is resuming" | tee -a "$LOG_FILE"
  resume_guard
fi

if [[ "$DRY_RUN" != "1" ]]; then
  if [[ -n "${PASSWORD_FILE:-}" ]]; then
    if [[ ! -r "$PASSWORD_FILE" ]]; then
      echo "cannot read PASSWORD_FILE: ${PASSWORD_FILE}" >&2
      exit 2
    fi
    PASSWORD="$(tr -d '\r' < "$PASSWORD_FILE")"
  else
    read -rsp "Password for ${KEY}: " PASSWORD
    echo
  fi
  trap 'unset PASSWORD' EXIT
fi

height() {
  local value attempt
  # Onyx RPC reads fail on a DNS or link blip, and one failed status query must
  # not end a run that is half settled.
  for attempt in 1 2 3 4 5; do
    value="$(curl -fsS --max-time 20 "${REMOTE}/status" | tr -d '\r' | sed -n 's/.*"latest_block_height":[[:space:]]*"\([0-9][0-9]*\)".*/\1/p')" || value=""
    if [[ "$value" =~ ^[0-9]+$ ]]; then
      printf '%s\n' "$value"
      return 0
    fi
    echo "chain height read ${attempt} failed, retrying" | tee -a "$LOG_FILE" >&2
    sleep 5
  done
  echo "cannot read chain height" >&2
  return 1
}

# call <name> <pkgpath> [--send <coins>] -func <name> [-args <value>]...
call() {
  local name="$1"
  local pkgpath="$2"
  shift 2
  local send=""
  # Settling a governance market reads GovDAO in the same transaction and
  # consumed 52417291 gas on Onyx, so the ceiling has to clear that with room.
  local gas="70000000"
  local fee="70000ugnot"
  local -a send_args=()
  if [[ "${1:-}" == "--send" ]]; then
    send="$2"
    send_args=(-send "$send")
    shift 2
  fi

  local output_file
  output_file="$(mktemp)"
  echo
  echo "=== ${name} ==="
  if [[ "$DRY_RUN" == "1" ]]; then
    rm -f "$output_file"
    printf 'DRY %s :: pkgpath %s%s %s\n' "$name" "$pkgpath" "${send:+ send ${send}}" "$*" | tee -a "$LOG_FILE"
    return 0
  fi
  if done_already "$name"; then
    rm -f "$output_file"
    echo "Skip ${name}: already recorded in ${JOURNAL}" | tee -a "$LOG_FILE"
    return 0
  fi
  if ! printf '%s\n' "$PASSWORD" | "$GNOKEY_BIN" maketx call \
    -pkgpath "$pkgpath" \
    -remote "$REMOTE" \
    -chainid "$CHAIN_ID" \
    -gas-wanted "$gas" \
    -gas-fee "$fee" \
    "${send_args[@]}" \
    -broadcast \
    -simulate test \
    -insecure-password-stdin=true \
    "$@" \
    "$KEY" > "$output_file" 2>&1; then
    tee -a "$LOG_FILE" < "$output_file"
    rm -f "$output_file"
    echo "${name} was not accepted" >&2
    return 1
  fi
  tee -a "$LOG_FILE" < "$output_file"

  # A dry simulation prints HEIGHT: 0 and an empty TX HASH, so both must be
  # present and well formed before the run continues.
  local tx_height
  local tx_hash
  tx_height="$(sed -n 's/^HEIGHT:[[:space:]]*\([0-9][0-9]*\).*/\1/p' "$output_file" | tail -n 1)"
  tx_hash="$(sed -n 's/^TX HASH:[[:space:]]*\([A-Za-z0-9+/][A-Za-z0-9+/=]*\).*/\1/p' "$output_file" | tail -n 1)"
  rm -f "$output_file"
  if [[ ! "$tx_height" =~ ^[0-9]+$ || ! "$tx_hash" =~ ^[A-Za-z0-9+/]{43}=$ ]]; then
    echo "cannot read transaction receipt for ${name}" >&2
    return 1
  fi
  printf '%s\t%s\t%s\n' "$name" "$tx_height" "$tx_hash" >> "$JOURNAL"

  local current
  while true; do
    current="$(height)"
    if [[ "$current" -gt "$tx_height" ]]; then
      break
    fi
    sleep 2
  done
  echo "Observed ${name}: height ${tx_height}, transaction ${tx_hash}, chain height ${current}" | tee -a "$LOG_FILE"
}

CURRENT="$(height)"
# A resumed run already has markets whose close heights are chain state, so the
# wait target comes from the realm. Deriving it from the current height instead
# pushes the deadline further out on every restart and never settles.
CLOSE="${RESUMED_CLOSE:-$(( CURRENT + CLOSE_OFFSET ))}"
echo "Current height ${CURRENT}, close height ${CLOSE}" | tee -a "$LOG_FILE"

# GovDAO proposal #4 is accepted on Onyx, so the two gov markets settle on a
# real record instead of a missing one, and both branches get a live result.
GOV_PROPOSAL="${GOV_PROPOSAL:-4}"

# Wrapping GNOT first gives the wrapped balance and wrapped supply markets a
# non-zero reading, so their YES branch is exercised deterministically.
call "Seed wrapped GNOT" "$WRAPPED_GNOT_PATH" --send "$STAKE" -func Deposit

KINDS=()
QUESTIONS=()
TARGETS=()
THRESHOLDS=()
# both takes a YES and a NO bet, single takes only YES so an Invalid outcome
# settles with a refund claim to make.
SIDES=()

add_market() {
  KINDS+=("$1")
  QUESTIONS+=("$2")
  TARGETS+=("$3")
  THRESHOLDS+=("$4")
  SIDES+=("$5")
}

# A question is the market as a bettor meets it: the coin, the amount, the
# direction. Base units belong to the resolver, not to the headline, and a
# threshold of 1 ugnot is a millionth of a GNOT, so it says so.
add_market balance "Will the test wallet hold at least 0.000001 GNOT when this market closes?" "$ADDRESS" 1 both
add_market wrapped_balance "Will the test wallet hold at least 1 wrapped GNOT when this market closes?" "$ADDRESS" 1 both
add_market supply "Will total GNOT supply be at least 0.000001 GNOT when this market closes?" "" 1 both
add_market wrapped_supply "Will total wrapped GNOT supply be at least 1 wrapped GNOT when this market closes?" "" 1 both
add_market balance "Will the test wallet hold at least 9223372036854.775807 GNOT when this market closes?" "$ADDRESS" 9223372036854775807 single
add_market gov_passes "Will GovDAO proposal ${GOV_PROPOSAL} be accepted when this market closes?" "$GOV_PROPOSAL" 0 both
add_market gov_denied "Will GovDAO proposal ${GOV_PROPOSAL} be denied when this market closes?" "$GOV_PROPOSAL" 0 both
add_market valset_count "Will the chain have at least 1 active validator when this market closes?" "" 1 both
add_market valset_count "Will the chain have at least 1000 active validators when this market closes?" "" 1000 both

# The feed kinds settle as soon as a registered submitter has reported a value,
# so they join the run only when an operator names them.
if [[ -n "${PRICE_SYMBOL:-}" && -n "${PRICE_THRESHOLD:-}" ]]; then
  price_whole=$(( PRICE_THRESHOLD / 100 ))
  price_cents=$(( PRICE_THRESHOLD % 100 ))
  if (( price_cents == 0 )); then
    price_words="\$${price_whole}"
  else
    price_words="\$${price_whole}.$(printf "%02d" "$price_cents")"
  fi
  add_market price_above "Will ${PRICE_SYMBOL} be above ${price_words} when this market closes?" "$PRICE_SYMBOL" "$PRICE_THRESHOLD" both
else
  echo "Skipping price_above: set PRICE_SYMBOL and PRICE_THRESHOLD once the feed has a reading." | tee -a "$LOG_FILE"
fi

if [[ -n "${MATCH_TARGET:-}" ]]; then
  case "${MATCH_TARGET##*:}" in
    home) match_words="a home win" ;;
    away) match_words="an away win" ;;
    *) match_words="a draw" ;;
  esac
  add_market match_win "Will ${MATCH_TARGET%%:*} finish with ${match_words}?" "$MATCH_TARGET" 0 both
else
  echo "Skipping match_win: set MATCH_TARGET as match-id:outcome once the feed has a result." | tee -a "$LOG_FILE"
fi

add_market external_report "Will the resolver realm report yes for this market before it closes?" "$RESOLVER_COUNTER_PATH" 0 both

COUNT="${#KINDS[@]}"
LAST=$(( COUNT - 1 ))
# The counter resolver settles after the shared close height, so its market has
# to be the last one created.
if [[ "${KINDS[$LAST]}" != "external_report" ]]; then
  echo "external_report must be the last market created" >&2
  exit 1
fi
REPORT_ID=$(( COUNT ))

for index in "${!KINDS[@]}"; do
  id=$(( index + 1 ))
  call "Create market ${id} (${KINDS[$index]})" "$REALM_PATH" \
    -func CreateMarket \
    -args "${QUESTIONS[$index]}" \
    -args "$CLOSE" \
    -args "${KINDS[$index]}" \
    -args "${TARGETS[$index]}" \
    -args "${THRESHOLDS[$index]}"
done

for index in "${!KINDS[@]}"; do
  id=$(( index + 1 ))
  call "Bet YES market ${id}" "$REALM_PATH" --send "$STAKE" -func Bet -args "$id" -args true
  if [[ "${SIDES[$index]}" == "both" ]]; then
    call "Bet NO market ${id}" "$REALM_PATH" --send "$STAKE" -func Bet -args "$id" -args false
  fi
done

if [[ "$DRY_RUN" == "1" ]]; then
  bets=0
  for side in "${SIDES[@]}"; do
    if [[ "$side" == "both" ]]; then
      bets=$(( bets + 2 ))
    else
      bets=$(( bets + 1 ))
    fi
  done
  echo
  echo "DRY planned ${COUNT} markets and ${bets} bets." | tee -a "$LOG_FILE"
  echo "Nothing was signed." | tee -a "$LOG_FILE"
  exit 0
fi

echo
echo "Waiting for block ${CLOSE}" | tee -a "$LOG_FILE"
while true; do
  # Assign in its own statement so a failed height read aborts the run instead
  # of silently ending the loop and settling before the close height.
  NOW="$(height)"
  if [[ "$NOW" -ge "$CLOSE" ]]; then
    break
  fi
  sleep 5
done
echo "Reached $(height)" | tee -a "$LOG_FILE"

for index in "${!KINDS[@]}"; do
  id=$(( index + 1 ))
  if [[ "$id" -eq "$REPORT_ID" ]]; then
    continue
  fi
  kind="${KINDS[$index]}"
  call "Settle market ${id} (${kind})" "$REALM_PATH" -func Settle -args "$id"
  call "Claim market ${id} (${kind})" "$REALM_PATH" -func Claim -args "$id"
done

# The counter market settles through the resolver realm published beside this
# release. Bump the watched counter, let the resolver report once the close
# height has passed, then settle and claim like every other market.
call "Increment watched counter" "$LEGACY_COUNTER_PATH" -func Increment
call "Trigger resolver market ${REPORT_ID}" "$RESOLVER_COUNTER_PATH" -func Trigger -args "$REPORT_ID" -args 1
call "Settle market ${REPORT_ID} (external_report)" "$REALM_PATH" -func Settle -args "$REPORT_ID"
call "Claim market ${REPORT_ID} (external_report)" "$REALM_PATH" -func Claim -args "$REPORT_ID"

echo
echo "Lifecycle complete. Log: ${LOG_FILE}" | tee -a "$LOG_FILE"
echo "Record these transactions in deployment/onyx.json before verification."
