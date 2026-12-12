#!/usr/bin/env bash
set -euo pipefail

COUNT="${1:-20}"
if [[ ! "$COUNT" =~ ^[0-9]+$ ]] || [[ "$COUNT" -lt 1 || "$COUNT" -gt 100 ]]; then
  echo "usage: scripts/testusers/generate-wallets.sh [count]" >&2
  exit 2
fi

RECOVERY_DIR="${TEST_USERS_RECOVERY_DIR:-$HOME/.config/gno/test-users-recovery}"

if [[ -n "${TEST_USERS_PASSWORD_FILE:-}" ]]; then
  if [[ ! -r "$TEST_USERS_PASSWORD_FILE" ]]; then
    echo "cannot read TEST_USERS_PASSWORD_FILE: ${TEST_USERS_PASSWORD_FILE}" >&2
    exit 2
  fi
  PASSWORD="$(tr -d '\r' < "$TEST_USERS_PASSWORD_FILE")"
else
  read -rsp "Password for the test user keyring: " PASSWORD
  echo
fi
trap 'unset PASSWORD' EXIT

mkdir -p "$RECOVERY_DIR"
chmod 700 "$RECOVERY_DIR"

created=0
for index in $(seq 1 "$COUNT"); do
  name="$(printf 'testuser%02d' "$index")"
  if gnokey list --remote "" 2>/dev/null | grep -q "\. ${name} "; then
    echo "exists ${name}"
    continue
  fi
  printf '%s\n%s\n' "$PASSWORD" "$PASSWORD" | gnokey add "$name" \
    --insecure-password-stdin \
    --remote "" \
    > "${RECOVERY_DIR}/${name}.log" 2>&1
  echo "created ${name}"
  created=$((created + 1))
done

echo
echo "Created ${created} wallet(s). Addresses:"
gnokey list --remote "" | grep 'testuser' | sed 's/ pub:.*//'
