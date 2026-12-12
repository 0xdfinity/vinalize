#!/usr/bin/env node
// Read-only check of the public Onyx RPC /status endpoint.
// Public data only. No secrets are read or printed, and no files are written.

const DEFAULT_RPC = "https://rpc.onyx.testnets.gno.land:443";
const EXPECTED_NETWORK = "onyx-1";
const TIMEOUT_MS = 15_000;

function finish(result, code) {
  console.log(JSON.stringify(result));
  process.exitCode = code;
}

function parseHeight(value) {
  if (typeof value === "string" && /^\d+$/.test(value)) return BigInt(value);
  if (typeof value === "number" && Number.isSafeInteger(value)) return BigInt(value);
  return null;
}

async function main() {
  const rpcUrl = (process.env.NEXT_PUBLIC_GNO_RPC_URL || DEFAULT_RPC).replace(/\/+$/, "");
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);

  let status;
  try {
    const response = await fetch(`${rpcUrl}/status`, {
      headers: { accept: "application/json" },
      signal: controller.signal,
    });
    if (!response.ok) {
      finish({ ok: false, rpcUrl, error: `status returned HTTP ${response.status}` }, 1);
      return;
    }
    status = await response.json();
  } catch (error) {
    finish({ ok: false, rpcUrl, error: `status request failed: ${error.message}` }, 1);
    return;
  } finally {
    clearTimeout(timer);
  }

  const network = status?.result?.node_info?.network ?? null;
  const catchingUp = status?.result?.sync_info?.catching_up ?? null;
  const height = parseHeight(status?.result?.sync_info?.latest_block_height);

  const checks = {
    network: network === EXPECTED_NETWORK,
    synced: catchingUp === false,
    positiveHeight: height !== null && height > 0n,
  };
  const ok = Object.values(checks).every(Boolean);

  finish(
    {
      ok,
      rpcUrl,
      network,
      catchingUp,
      latestBlockHeight: height === null ? null : height.toString(),
      checks,
    },
    ok ? 0 : 1,
  );
}

main().catch((error) => {
  finish({ ok: false, error: `unexpected failure: ${error.message}` }, 1);
});
