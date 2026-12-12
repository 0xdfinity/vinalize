// Temporary probe utility for chain state (not a deliverable).
import { Buffer } from "node:buffer";

const root = process.env.PROBE_RPC_ROOT ?? "https://rpc.onyx.testnets.gno.land:443";

function buildAbciUrl(path, data) {
  const encoded = Buffer.from(data, "utf8").toString("base64");
  return `${root}/abci_query?path=%22${encodeURIComponent(path)}%22&data=%22${encodeURIComponent(encoded)}%22`;
}

async function requestJson(url) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);
  try {
    const response = await fetch(url, { headers: { accept: "application/json" } });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return await response.json();
  } finally {
    clearTimeout(timer);
  }
}

export async function qeval(expression) {
  const payload = await requestJson(buildAbciUrl("vm/qeval", expression));
  const base = payload?.result?.response?.ResponseBase;
  if (!base) throw new Error("missing ResponseBase");
  const error = base.Error ?? base.error ?? null;
  const errorText = error === null ? null : (typeof error === "string" ? error : JSON.stringify(error));
  if (errorText !== null || (base.Log ?? "") !== "") throw new Error(`${expression}: ${errorText ?? base.Log}`);
  let text = Buffer.from(base.Data ?? "", "base64").toString("utf8").trim();
  for (let i = 0; i < 6; i += 1) {
    let changed = false;
    if (text.startsWith("(") && text.endsWith(")")) { text = text.slice(1, -1).trim(); changed = true; }
    const quoted = text.match(/^"(?:[^"\\]|\\.)*"$/);
    if (quoted) { text = JSON.parse(quoted[0]).trim(); changed = true; }
    if (!changed) break;
  }
  return text;
}

const args = process.argv.slice(2);
for (const expression of args) {
  try {
    const value = await qeval(expression);
    console.log(`OK ${expression}\n=> ${value.slice(0, 1200)}`);
  } catch (error) {
    console.log(`ERR ${expression}: ${error.message}`);
  }
}
