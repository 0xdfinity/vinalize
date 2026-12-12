import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:http";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const helperPath = join(dirname(fileURLToPath(import.meta.url)), "assert-empty-realm.mjs");
const realmPath = "gno.land/r/g1pymrz428hx9fwat04ahwxe9y9hlvetjw7y0p2t/vinalize";

async function runHelper(t, body, status = 200) {
  const server = createServer((_request, response) => {
    response.statusCode = status;
    response.setHeader("content-type", "application/json");
    response.end(typeof body === "string" ? body : JSON.stringify(body));
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const remote = `http://127.0.0.1:${server.address().port}`;
  const child = spawn(process.execPath, [helperPath, realmPath, remote], {
    stdio: ["ignore", "pipe", "pipe"],
  });
  let stdout = "";
  let stderr = "";
  child.stdout.on("data", (chunk) => { stdout += chunk; });
  child.stderr.on("data", (chunk) => { stderr += chunk; });
  const [code] = await once(child, "close");
  return { code, stdout, stderr };
}

function abciResponse(view, { code = 0, error = null, log = "" } = {}) {
  const data = Buffer.from(`(${JSON.stringify(JSON.stringify(view))} string)`, "utf8").toString("base64");
  return { result: { response: { ResponseBase: { Code: code, Error: error, Log: log, Data: data } } } };
}

test("accepts a realm with no markets", async (t) => {
  const result = await runHelper(t, abciResponse({ markets: [] }));
  assert.equal(result.code, 0, result.stderr);
  assert.equal(JSON.parse(result.stdout).markets, 0);
});

test("rejects a realm that already contains a market", async (t) => {
  const result = await runHelper(t, abciResponse({ markets: [{ id: "1" }] }));
  assert.equal(result.code, 1, result.stderr);
  assert.match(result.stderr, /is not empty: 1 markets/);
});

test("rejects a malformed market view", async (t) => {
  const result = await runHelper(t, abciResponse({ markets: null }));
  assert.equal(result.code, 2, result.stderr);
  assert.match(result.stderr, /cannot confirm empty realm/);
});

// A view whose markets field is not an array must never read as clean: an
// empty string has length 0 and would otherwise report an empty realm.
test("rejects a view whose markets field is not an array", async (t) => {
  const result = await runHelper(t, abciResponse({ markets: "" }));
  assert.equal(result.code, 2, result.stderr);
  assert.match(result.stderr, /markets array/);
});

test("rejects an ABCI error", async (t) => {
  const result = await runHelper(t, abciResponse(null, {
    code: 1,
    error: { "@type": "/vm.InvalidPackageError" },
    log: "realm unavailable",
  }));
  assert.equal(result.code, 2, result.stderr);
  assert.match(result.stderr, /cannot confirm empty realm/);
});

test("rejects an HTTP failure", async (t) => {
  const result = await runHelper(t, { error: "unavailable" }, 503);
  assert.equal(result.code, 2, result.stderr);
  assert.match(result.stderr, /HTTP 503/);
});

test("rejects malformed JSON", async (t) => {
  const result = await runHelper(t, "{not-json");
  assert.equal(result.code, 2, result.stderr);
  assert.match(result.stderr, /cannot confirm empty realm/);
});

// A failed query can still carry a decodable empty payload, so this pins the
// ABCI status gate independently of the market view shape check.
test("rejects a failed query that carries an empty market payload", async (t) => {
  const result = await runHelper(t, abciResponse({ markets: [] }, {
    code: 1,
    error: { "@type": "/vm.InvalidPackageError" },
    log: "realm unavailable",
  }));
  assert.equal(result.code, 2, result.stderr);
  assert.match(result.stderr, /cannot confirm empty realm/);
});
