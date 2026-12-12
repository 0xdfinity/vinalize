#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")/.."

# The feed realm gives its admin seat to the first direct caller and never lets
# it move again, and only the admin can register the submitter that the relayer
# signs as. Both transactions are permanent, so this run exists to make them
# once, deliberately, from the deployer key.

ADDRESS="g15m4r7j2udel0ayxnvg77e5gesqjvqs4rna8plc"
REMOTE="https://rpc.onyx.testnets.gno.land:443"
CHAIN_ID="onyx-1"
KEY="vinalize-deployer"
FEED_PATH="gno.land/r/${ADDRESS}/feed"
LOG_DIR="deployment/broadcast"
LOG_FILE="${LOG_DIR}/feed-init.log"

# The relayer signs its submissions from its own key, never the deployer key, so
# the address has to be supplied rather than assumed.
RELAYER_ADDRESS="${RELAYER_ADDRESS:-}"
if [[ ! "$RELAYER_ADDRESS" =~ ^g1[0-9a-z]{38}$ ]]; then
  echo "RELAYER_ADDRESS must be the wallet address the relayer signs from" >&2
  echo "example: RELAYER_ADDRESS=g1... PASSWORD_FILE=... bash scripts/init-feed-onyx.sh" >&2
  exit 2
fi

mkdir -p "$LOG_DIR"
: > "$LOG_FILE"

echo "Checking ${FEED_PATH} has no submitters yet" | tee -a "$LOG_FILE"
node scripts/assert-feed-open.mjs "$FEED_PATH" "$REMOTE" --pending "$RELAYER_ADDRESS" | tee -a "$LOG_FILE"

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

height() {
  local value
  value="$(curl -fsS "${REMOTE}/status" | tr -d '\r' | sed -n 's/.*"latest_block_height":[[:space:]]*"\([0-9][0-9]*\)".*/\1/p')"
  if [[ ! "$value" =~ ^[0-9]+$ ]]; then
    echo "cannot read chain height" >&2
    return 1
  fi
  printf '%s\n' "$value"
}

# call <name> <pkgpath> -func <name> [-args <value>]...
call() {
  local name="$1"
  local pkgpath="$2"
  shift 2

  local output_file
  output_file="$(mktemp)"
  echo
  echo "=== ${name} ==="
  if ! printf '%s\n' "$PASSWORD" | gnokey maketx call \
    -pkgpath "$pkgpath" \
    -remote "$REMOTE" \
    -chainid "$CHAIN_ID" \
    -gas-wanted 50000000 \
    -gas-fee 50000ugnot \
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

call "Claim feed admin" "$FEED_PATH" -func ClaimAdmin
call "Register relayer submitter" "$FEED_PATH" -func AddSubmitter -args "$RELAYER_ADDRESS"

echo
echo "Confirming the realm now accepts ${RELAYER_ADDRESS}" | tee -a "$LOG_FILE"
node scripts/assert-feed-open.mjs "$FEED_PATH" "$REMOTE" --expect "$RELAYER_ADDRESS" | tee -a "$LOG_FILE"

echo
echo "Feed ready. Log: ${LOG_FILE}" | tee -a "$LOG_FILE"
echo "Record the ClaimAdmin and AddSubmitter transactions in deployment/onyx.json."
echo "Next: run the relayer with RELAYER_BROADCAST=yes so the feed holds prices and results."
