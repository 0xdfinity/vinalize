#!/usr/bin/env bash
# Runs the Onyx lifecycle detached from the calling shell and retries it while
# the journal is still moving, so a dropped link, a closed terminal, or an
# expired chat session cannot leave the board half settled.
#
#   PASSWORD_FILE=/path/to/pass bash scripts/run-lifecycle-detached.sh
#   FOREGROUND=1 ... to run in the calling shell instead of detaching.
#
# On WSL hosts the detached process is torn down when the last wsl.exe client
# exits, so a Windows-side launcher that keeps one client open for each attempt
# is what actually survives there. The journal makes the restart resume.
set -uo pipefail
cd "$(dirname "$0")/.."

export GNOKEY_BIN="${GNOKEY_BIN:-gnokey}"
ATTEMPTS="${ATTEMPTS:-8}"
SUPERVISOR_LOG="deployment/broadcast/lifecycle-supervisor.log"
mkdir -p deployment/broadcast

if [[ "${DRY_RUN:-0}" != "1" && -z "${PASSWORD_FILE:-}" ]]; then
  echo "PASSWORD_FILE must name the passphrase file for a detached run" >&2
  exit 2
fi

run() {
  local attempt
  for attempt in $(seq 1 "$ATTEMPTS"); do
    echo "[supervisor] attempt ${attempt} at $(date -u +%FT%TZ)"
    if bash scripts/lifecycle-onyx.sh; then
      echo "[supervisor] lifecycle finished"
      return 0
    fi
    echo "[supervisor] attempt ${attempt} stopped early, resuming in 30s"
    sleep 30
  done
  echo "[supervisor] giving up after ${ATTEMPTS} attempts" >&2
  return 1
}

if [[ "${FOREGROUND:-0}" == "1" ]]; then
  run >> "$SUPERVISOR_LOG" 2>&1
  exit $?
fi

setsid nohup env FOREGROUND=1 bash scripts/run-lifecycle-detached.sh >/dev/null 2>&1 &
echo "detached supervisor pid $!"
echo "watch: tail -f deployment/broadcast/lifecycle-vinalize.log deployment/broadcast/lifecycle-supervisor.log"
