#!/usr/bin/env bash
set -euo pipefail

MODE="${1:-dry}"
if [[ "$MODE" != "dry" && "$MODE" != "broadcast" ]]; then
  echo "usage: scripts/deploy-onyx.sh [dry|broadcast]" >&2
  exit 2
fi

cd "$(dirname "$0")/.."

ADDRESS="g15m4r7j2udel0ayxnvg77e5gesqjvqs4rna8plc"
REMOTE="https://rpc.onyx.testnets.gno.land:443"
CHAIN_ID="onyx-1"
KEY="vinalize-deployer"
PACKAGE_PATH="gno.land/p/${ADDRESS}/vinalize"
FEED_PATH="gno.land/r/${ADDRESS}/feed"
REALM_PATH="gno.land/r/${ADDRESS}/vinalize"
HOST_PATH="gno.land/r/${ADDRESS}/vinalize_host"
RESOLVER_PATH="gno.land/r/${ADDRESS}/resolver_counter"
MAX_DEPOSIT="10000000ugnot"
LOG_DIR="deployment/broadcast"
PROBE_GAS="200000000"

mkdir -p "$LOG_DIR"

# A failed step must be repeatable without re-publishing a step that already
# landed, so the run selects steps by label. Publishing over a realm is
# irreversible, so probes run before any credential is read and a non-zero
# probe aborts under set -e. Package paths are not probed; the availability
# tool only resolves realm paths.
STEPS="${STEPS:-vinalize-package feed vinalize vinalize-host resolver-counter}"

selects() {
  case " ${STEPS} " in
    *" $1 "*) return 0 ;;
    *) return 1 ;;
  esac
}

probed=""
for spec in "feed:${FEED_PATH}" "vinalize:${REALM_PATH}" "vinalize-host:${HOST_PATH}" "resolver-counter:${RESOLVER_PATH}"; do
  label="${spec%%:*}"
  path="${spec#*:}"
  if selects "${label}"; then
    GNO_REMOTE="$REMOTE" node scripts/check-realm-available.mjs "$path"
    probed="${probed}${probed:+, }${path}"
  fi
done

echo "New publications: ${probed}"
echo "Feed is published first because the market realm imports it; the host realm and the resolver example follow the market realm."

if [[ "$MODE" == "broadcast" ]]; then
  for spec in "vinalize-package:PKG_GAS" "feed:FEED_GAS" "vinalize:REALM_GAS" "vinalize-host:HOST_GAS" "resolver-counter:RESOLVER_GAS"; do
    label="${spec%%:*}"
    var="${spec#*:}"
    if ! selects "${label}"; then
      continue
    fi
    if [[ -z "${!var:-}" ]]; then
      echo "set ${var} from a successful dry run before broadcast" >&2
      exit 2
    fi
    if [[ ! "${!var}" =~ ^[0-9]+$ ]]; then
      echo "${var} must be a plain non-negative integer, got: ${!var}" >&2
      exit 2
    fi
  done
fi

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

SIMULATE="only"
if [[ "$MODE" == "broadcast" ]]; then
  SIMULATE="test"
fi

publish() {
  local label="$1" pkgdir="$2" pkgpath="$3" gas="$4"
  local log="${LOG_DIR}/${label}-${MODE}.log"
  echo
  echo "=== ${pkgpath} (${MODE}, gas ${gas}) ==="
  set +e
  printf '%s\n' "$PASSWORD" | gnokey maketx addpkg \
    -pkgdir "$pkgdir" \
    -pkgpath "$pkgpath" \
    -remote "$REMOTE" \
    -chainid "$CHAIN_ID" \
    -gas-wanted "$gas" \
    -gas-fee "200000ugnot" \
    -max-deposit "$MAX_DEPOSIT" \
    -broadcast \
    -simulate "$SIMULATE" \
    -insecure-password-stdin=true \
    "$KEY" 2>&1 | tee "$log"
  local rc=("${PIPESTATUS[@]}")
  set -e
  if [[ "${rc[0]}" -ne 0 ]] || grep -q -- "--= Error =--" "$log"; then
    echo "publish ${pkgpath} failed; see ${log}" >&2
    exit 1
  fi
}

run_step() {
  local label="$1" pkgdir="$2" pkgpath="$3" gas_var="$4"
  if ! selects "${label}"; then
    echo
    echo "=== ${pkgpath} skipped (not in STEPS) ==="
    return 0
  fi
  publish "${label}" "${pkgdir}" "${pkgpath}" "${!gas_var:-$PROBE_GAS}"
}

run_step "vinalize-package" ./p/vinalize "$PACKAGE_PATH" PKG_GAS
run_step "feed" ./r/feed "$FEED_PATH" FEED_GAS
run_step "vinalize" ./r/vinalize "$REALM_PATH" REALM_GAS
run_step "vinalize-host" ./examples/vinalize-host "$HOST_PATH" HOST_GAS
run_step "resolver-counter" ./examples/resolver-counter "$RESOLVER_PATH" RESOLVER_GAS

if [[ "$MODE" == "dry" ]]; then
  echo
  echo "Dry run complete. Nothing was broadcast."
  echo "Record the measured gas for each step, then set PKG_GAS, FEED_GAS, REALM_GAS, HOST_GAS, and RESOLVER_GAS to ceilings above those measurements."
else
  echo
  echo "Broadcast complete. Logs: ${LOG_DIR}/"
  echo "Verify with: node scripts/verify-deployment.mjs"
fi
