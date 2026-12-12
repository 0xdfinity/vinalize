import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:http";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { submittersOf } from "./assert-feed-open.mjs";

const helperPath = join(dirname(fileURLToPath(import.meta.url)), "assert-feed-open.mjs");
const feedPath = "gno.land/r/g15m4r7j2udel0ayxnvg77e5gesqjvqs4rna8plc/feed";
const SUBMITTER = "g1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqf5";

async function runHelper(t, body, args = [], status = 200) {
  const server = createServer((_request, response) => {
    response.statusCode = status;
    response.setHeader("content-type", "application/json");
    response.end(typeof body === "string" ? body : JSON.stringify(body));
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const remote = `http://127.0.0.1:${server.address().port}`;
  const child = spawn(process.execPath, [helperPath, feedPath, remote, ...args], {
    stdio: ["ignore", "pipe", "pipe"],
  });
  let stdout = "";
  let stderr = "";
  child.stdout.on("data", (chunk) => { stdout += chunk; });
  child.stderr.on("data", (chunk) => { stderr += chunk; });
  const [code] = await once(child, "close");
  return { code, stdout, stderr };
}

function abciResponse(repr, { code = 0, error = null, log = "" } = {}) {
  const data = Buffer.from(`(${JSON.stringify(repr)} string)`, "utf8").toString("base64");
  return { result: { response: { ResponseBase: { Code: code, Error: error, Log: log, Data: data } } } };
}

test("reads addresses out of the realm slice repr", () => {
  assert.deepEqual(submittersOf(`(slice[] [].uverse.address)`), []);
  assert.deepEqual(submittersOf(`([${SUBMITTER}] slice)`), [SUBMITTER]);
  assert.deepEqual(submittersOf(`([${SUBMITTER} ${SUBMITTER}] slice)`).length, 2);
});

test("accepts a feed with no registered submitters", async (t) => {
  const result = await runHelper(t, abciResponse("(slice[] [].uverse.address)"));
  assert.equal(result.code, 0, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout), {
    ok: true,
    feedPath,
    submitters: 0,
    pendingSubmitter: null,
  });
});

test("refuses a feed that already has submitters", async (t) => {
  const result = await runHelper(t, abciResponse(`([${SUBMITTER}] slice)`));
  assert.equal(result.code, 1);
  assert.match(result.stderr, /already has submitters/);
  assert.match(result.stderr, new RegExp(SUBMITTER));
});

test("refuses a submitter argument that is not a wallet address", async (t) => {
  const result = await runHelper(t, abciResponse("(slice[] [].uverse.address)"), ["--pending", "not-an-address"]);
  assert.equal(result.code, 2);
  assert.match(result.stderr, /not a wallet address/);
});

test("refuses two modes at once", async (t) => {
  const result = await runHelper(t, abciResponse("(slice[] [].uverse.address)"), [
    "--pending", SUBMITTER, "--expect", SUBMITTER,
  ]);
  assert.equal(result.code, 2);
  assert.match(result.stderr, /not both/);
});

test("confirms the address a run just registered", async (t) => {
  const result = await runHelper(t, abciResponse(`([${SUBMITTER}] slice)`), ["--expect", SUBMITTER]);
  assert.equal(result.code, 0, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout), {
    ok: true,
    feedPath,
    registered: SUBMITTER,
    submitters: [SUBMITTER],
  });
});

test("fails the post-check when the address is missing", async (t) => {
  const result = await runHelper(t, abciResponse("(slice[] [].uverse.address)"), ["--expect", SUBMITTER]);
  assert.equal(result.code, 1);
  assert.match(result.stderr, /is not a registered submitter/);
});

test("exits two when the realm query fails", async (t) => {
  const result = await runHelper(t, abciResponse("", { code: 4, error: { message: "bad pkg path" } }));
  assert.equal(result.code, 2);
  assert.match(result.stderr, /cannot confirm an open feed/);
});
