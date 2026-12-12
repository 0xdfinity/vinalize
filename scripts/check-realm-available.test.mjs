import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:http";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const helperPath = join(dirname(fileURLToPath(import.meta.url)), "check-realm-available.mjs");
const realmPath = "gno.land/r/g1pymrz428hx9fwat04ahwxe9y9hlvetjw7y0p2t/vinalize";
const missingLog = `package "${realmPath}" is not available`;

// The live Onyx RPC wraps the missing-package message in a multi-line
// diagnostic; this is the captured shape of that response.
const diagnosticLog = [
  "--= Error =--",
  "Data: &vm.InvalidPackageError{abciError:vm.abciError{}}",
  "Msg Traces:",
  `    0  /gnoroot/tm2/pkg/errors/errors.go:103 - ${missingLog}`,
  "Stack Trace:",
  "    0  /gnoroot/tm2/pkg/errors/errors.go:93",
].join("\n");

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
  const child = spawn(process.execPath, [helperPath, realmPath], {
    env: { ...process.env, GNO_REMOTE: remote },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let stdout = "";
  let stderr = "";
  child.stdout.on("data", (chunk) => { stdout += chunk; });
  child.stderr.on("data", (chunk) => { stderr += chunk; });
  const [code] = await once(child, "close");
  return { code, stdout, stderr };
}

function abciResponse({ code = 0, error = null, log = "" }) {
  return { result: { response: { ResponseBase: { Code: code, Error: error, Log: log } } } };
}

test("accepts only the exact missing-package response as available", async (t) => {
  const result = await runHelper(t, abciResponse({
    code: 1,
    error: { "@type": "/vm.InvalidPackageError" },
    log: missingLog,
  }));
  assert.equal(result.code, 0, result.stderr);
  assert.match(result.stdout, /is available/);
});

test("accepts the live diagnostic wrapping the missing-package sentence", async (t) => {
  const result = await runHelper(t, abciResponse({
    code: 1,
    error: { "@type": "/vm.InvalidPackageError" },
    log: diagnosticLog,
  }));
  assert.equal(result.code, 0, result.stderr);
  assert.match(result.stdout, /is available/);
});

test("rejects a diagnostic naming a different realm", async (t) => {
  const result = await runHelper(t, abciResponse({
    code: 1,
    error: { "@type": "/vm.InvalidPackageError" },
    log: diagnosticLog.replace(realmPath, "gno.land/r/someone/else"),
  }));
  assert.equal(result.code, 2, result.stderr);
  assert.match(result.stderr, /cannot determine availability/);
});

test("rejects an existing realm", async (t) => {
  const result = await runHelper(t, abciResponse({}));
  assert.equal(result.code, 1, result.stderr);
  assert.match(result.stderr, /already deployed/);
});

test("rejects a different error type with the missing-package log", async (t) => {
  const result = await runHelper(t, abciResponse({
    code: 1,
    error: { "@type": "/vm.InvalidRealmPathError" },
    log: missingLog,
  }));
  assert.equal(result.code, 2, result.stderr);
  assert.match(result.stderr, /cannot determine availability/);
});

test("rejects the missing-package type with a different log", async (t) => {
  const result = await runHelper(t, abciResponse({
    code: 1,
    error: { "@type": "/vm.InvalidPackageError" },
    log: "package is unavailable",
  }));
  assert.equal(result.code, 2, result.stderr);
  assert.match(result.stderr, /cannot determine availability/);
});

test("rejects an HTTP failure", async (t) => {
  const result = await runHelper(t, { error: "unavailable" }, 503);
  assert.equal(result.code, 2, result.stderr);
  assert.match(result.stderr, /HTTP 503/);
});

test("rejects malformed JSON", async (t) => {
  const result = await runHelper(t, "{not-json");
  assert.equal(result.code, 2, result.stderr);
  assert.match(result.stderr, /cannot determine availability/);
});

test("rejects a response without ResponseBase", async (t) => {
  const result = await runHelper(t, { result: { response: {} } });
  assert.equal(result.code, 2, result.stderr);
  assert.match(result.stderr, /cannot determine availability/);
});
