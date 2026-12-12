#!/usr/bin/env bash
set -euo pipefail

# Funds the generated test wallets from the release deployer. The public faucet
# sits behind an IP and captcha check, so it cannot serve an automated board.
#
# One send per transaction: gnokey takes a single -to/-send pair, so repeat
# flags silently collapse to the last one. The fee stays tight because the
# chain debits the declared gas fee in full, not the gas actually used.

REMOTE="${TEST_USERS_REMOTE:-https://rpc.onyx.testnets.gno.land:443}"
CHAIN_ID="${TEST_USERS_CHAIN_ID:-onyx-1}"
KEY_NAME="${TEST_USERS_DEPLOYER_KEY:-vinalize-deployer}"
AMOUNT="${TEST_USERS_AMOUNT:-3000000}"
if [[ ! "$AMOUNT" =~ ^[0-9]+$ ]]; then
  echo "TEST_USERS_AMOUNT must be a bare ugnot integer" >&2
  exit 2
fi
MODE="${TEST_USERS_MODE:-dry}"
WALLET_FILE="${TEST_USERS_WALLET_FILE:-$(dirname "$0")/wallets.txt}"
BALANCES_URL="${TEST_USERS_BALANCES_URL:-$REMOTE/abci_query}"

if [[ "$MODE" != "dry" && "$MODE" != "broadcast" ]]; then
  echo "TEST_USERS_MODE must be dry or broadcast" >&2
  exit 2
fi
if [[ "$MODE" == "broadcast" && "${TEST_USERS_BROADCAST:-}" != "yes" ]]; then
  echo "broadcast additionally requires TEST_USERS_BROADCAST=yes" >&2
  exit 2
fi

PASSWORD_FILE="${TEST_USERS_PASSWORD_FILE:?set TEST_USERS_PASSWORD_FILE for the deployer key}"
if [[ ! -r "$PASSWORD_FILE" ]]; then
  echo "cannot read TEST_USERS_PASSWORD_FILE: ${PASSWORD_FILE}" >&2
  exit 2
fi
if [[ ! -r "$WALLET_FILE" ]]; then
  echo "cannot read ${WALLET_FILE}; run scripts/testusers/generate-wallets.sh first" >&2
  exit 2
fi

mapfile -t ADDRESSES < <(grep -E '^g1[0-9a-z]+$' "$WALLET_FILE")
if [[ "${#ADDRESSES[@]}" -eq 0 ]]; then
  echo "no wallet addresses in ${WALLET_FILE}" >&2
  exit 2
fi

# Abci returns the coin list base64 encoded inside a JSON string, empty for an
# account that has never held a coin.
balance_of() {
  local encoded
  encoded="$(curl -fsS --max-time 20 "${BALANCES_URL}?path=%22bank/balances/$1%22&data=%22%22" \
    | tr -d '\r\n' \
    | sed -n 's/.*"Data": *"\([^"]*\)".*/\1/p' \
    | head -1)"
  [[ -z "$encoded" ]] && return
  printf '%s' "$encoded" | base64 -d 2>/dev/null | tr -d '"'
}

# gnokey puts the hash on the TX HASH line when it broadcasts and leaves that
# line bare under simulation, so the value may sit inline or on the next line.
last_hash() {
  tr -d '\r' < /tmp/vinalize-fund-last.log | awk '
    /TX HASH/ {
      inline = $0
      sub(/.*TX HASH:[ \t]*/, "", inline)
      if (inline != "") { print inline; exit }
      looking = 1
      next
    }
    looking && NF { print $1; exit }
  '
}

SIMULATE="only"
BROADCAST_FLAG=()
if [[ "$MODE" == "broadcast" ]]; then
  SIMULATE="test"
  BROADCAST_FLAG=(-broadcast)
fi

# A wallet is only skipped when it already holds the full amount, so a rerun
# tops up a wallet that a partial or failed pass left short.
held_ugnot() {
  printf '%s' "${1:-}" | tr ',' '\n' | awk '/^([0-9]+)ugnot$/{ sub(/ugnot$/, ""); print; exit }'
}

funded=0
skipped=0
failed=0
for address in "${ADDRESSES[@]}"; do
  held="$(held_ugnot "$(balance_of "$address")")"
  if [[ -n "$held" && "$held" -ge "$AMOUNT" ]]; then
    echo "skip ${address} (${held}ugnot)"
    skipped=$((skipped + 1))
    continue
  fi
  if ! tr -d '\r' < "$PASSWORD_FILE" | gnokey maketx send "$KEY_NAME" \
    -remote "$REMOTE" \
    -chainid "$CHAIN_ID" \
    -gas-wanted 2000000 \
    -gas-fee 100000ugnot \
    -simulate "$SIMULATE" \
    "${BROADCAST_FLAG[@]}" \
    -insecure-password-stdin=true \
    -to "$address" \
    -send "${AMOUNT}ugnot" > /tmp/vinalize-fund-last.log 2>&1; then
    echo "FAILED ${address}: $(grep -A3 -- '--= Error' /tmp/vinalize-fund-last.log | tr -d '\r' | tr '\n' ' ' | head -c 220)"
    failed=$((failed + 1))
    continue
  fi
  hash="$(last_hash)"
  if [[ "$MODE" != "broadcast" ]]; then
    echo "would send ${AMOUNT}ugnot to ${address} (simulated)"
    funded=$((funded + 1))
    continue
  fi
  # The printed hash is not proof that the wallet can bet, so the balance is
  # read back from the chain before the wallet counts as funded.
  arrived=""
  for _ in 1 2 3 4 5 6; do
    sleep 6
    arrived="$(held_ugnot "$(balance_of "$address")")"
    [[ -n "$arrived" && "$arrived" -ge "$AMOUNT" ]] && break
    arrived=""
  done
  if [[ -z "$arrived" ]]; then
    echo "UNCONFIRMED ${address}: hash ${hash:-unreadable} but the balance never reached ${AMOUNT}ugnot"
    failed=$((failed + 1))
    continue
  fi
  echo "sent ${AMOUNT}ugnot to ${address} ${hash:-unreadable} balance ${arrived}"
  funded=$((funded + 1))
done

echo
echo "funded ${funded}, skipped ${skipped}, failed ${failed} of ${#ADDRESSES[@]} (${MODE})"
if [[ "$failed" -gt 0 ]]; then
  exit 1
fi
