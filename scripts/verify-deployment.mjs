#!/usr/bin/env node

import { createHash } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { isDeepStrictEqual } from "node:util";

const TIMEOUT_MS = 15_000;
const DECIMAL = /^\d+$/;
const SIGNED_DECIMAL = /^-?\d+$/;
const ADDRESS = /^g1[0-9a-z]{38}$/;
const MARKET_STATUSES = new Set(["open", "resolved"]);
const OUTCOMES = new Set(["unresolved", "yes", "no", "invalid"]);
const RESOLVER_KINDS = new Set([
  "balance", "wrapped_balance", "supply", "wrapped_supply",
  "gov_passes", "gov_denied", "valset_count", "price_above", "match_win",
  "external_report",
]);
const RESOLVER_UNITS = new Set(["ugnot", "wugnot", "gov", "validators", "scaled", "outcome", "report"]);
const EXTERNAL_REPORTED = new Set(["yes", "no", "pending"]);
const GOV_PROPOSAL_ID = /^(0|[1-9][0-9]{0,5})$/;
const FEED_SYMBOL = /^[A-Z0-9]{1,16}$/;
const FEED_MATCH_TARGET = /^[a-z0-9-]{4,64}:[a-z-]{1,32}$/;
const WRAPPED_GNOT_PATH = "gno.land/r/gnoland/wugnot";
const SIDES = new Set(["yes", "no"]);
const MAX_MARKETS = 100;
const ACTIVITY_LIMIT = 10;
const LEADERBOARD_LIMIT = 10;
const MAX_TX_BYTES = 4 * 1024 * 1024;
const MAX_PACKAGE_FILES = 128;
const scriptsDirectory = dirname(fileURLToPath(import.meta.url));
const defaultRepoRoot = resolve(scriptsDirectory, "..");

class VerificationFailure extends Error {
  constructor(message, context = {}) {
    super(message);
    this.name = "VerificationFailure";
    this.context = context;
  }
}

function fail(message, context = {}) {
  throw new VerificationFailure(message, context);
}

function emit(result) {
  console.log(JSON.stringify(result));
  process.exitCode = result.ok ? 0 : 1;
}

function isObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isDecimal(value) {
  return typeof value === "string" && DECIMAL.test(value);
}

function isSignedDecimal(value) {
  return typeof value === "string" && SIGNED_DECIMAL.test(value);
}

function isCount(value) {
  return Number.isSafeInteger(value) && value >= 0;
}

function isAddress(value) {
  return typeof value === "string" && ADDRESS.test(value);
}

// Mirrors validatedExternalResolverTarget in r/vinalize/create.gno exactly:
// gno.land/r/<account>[/<package>...], at most 100 characters, each segment
// limited to [a-z0-9_-] with dots allowed after the account segment.
function isExternalResolverTarget(value) {
  if (typeof value !== "string" || !value.startsWith("gno.land/r/") || value.length > 100) return false;
  const segments = value.slice("gno.land/r/".length).split("/");
  if (segments.length < 2) return false;
  return segments.every((segment, index) => {
    if (segment.length === 0) return false;
    return [...segment].every((char) =>
      /[a-z0-9_-]/.test(char) || (char === "." && index > 0)
    );
  });
}

function readUvarint(bytes, offset, label) {
  let value = 0;
  let shift = 0;
  for (let index = 0; index < 10; index += 1) {
    if (offset >= bytes.length) throw new Error(`${label}: truncated varint`);
    const next = bytes[offset];
    offset += 1;
    if (index === 9 && next > 1) throw new Error(`${label}: oversized varint`);
    value += (next & 0x7f) * 2 ** shift;
    if ((next & 0x80) === 0) {
      if (!Number.isSafeInteger(value)) throw new Error(`${label}: oversized varint`);
      return { value, offset };
    }
    shift += 7;
  }
  throw new Error(`${label}: oversized varint`);
}

function aminoFields(bytes, label, allowed, repeated = []) {
  const fields = new Map();
  let offset = 0;
  let previous = 0;
  let count = 0;
  while (offset < bytes.length) {
    const header = readUvarint(bytes, offset, label);
    offset = header.offset;
    const number = Math.floor(header.value / 8);
    const wireType = header.value % 8;
    if (number < previous || (number === previous && !repeated.includes(number)) || !allowed.includes(number)) {
      throw new Error(`${label}: invalid field ${number}`);
    }
    if (wireType !== 2) throw new Error(`${label}: unsupported wire type ${wireType}`);
    const length = readUvarint(bytes, offset, label);
    offset = length.offset;
    if (length.value > bytes.length - offset) throw new Error(`${label}: truncated field ${number}`);
    const value = bytes.subarray(offset, offset + length.value);
    offset += length.value;
    if (fields.has(number) && !repeated.includes(number)) throw new Error(`${label}: duplicate field ${number}`);
    const values = fields.get(number) ?? [];
    values.push(value);
    fields.set(number, values);
    previous = number;
    count += 1;
    if (count > MAX_PACKAGE_FILES + 16) throw new Error(`${label}: too many fields`);
  }
  return fields;
}

function aminoValue(fields, number, label, required = true) {
  const values = fields.get(number);
  if (!values || values.length !== 1) {
    if (required) throw new Error(`${label}: missing field ${number}`);
    return null;
  }
  return values[0];
}

function aminoText(bytes, label) {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    throw new Error(`${label}: invalid UTF-8`);
  }
}

function decodeAny(bytes) {
  const fields = aminoFields(bytes, "message", [1, 2]);
  return {
    type: aminoText(aminoValue(fields, 1, "message"), "message type"),
    value: aminoValue(fields, 2, "message"),
  };
}

function decodeTransaction(bytes) {
  const fields = aminoFields(bytes, "transaction", [1, 2, 3, 4], [1, 3]);
  const messages = fields.get(1) ?? [];
  const signatures = fields.get(3) ?? [];
  if (messages.length !== 1) throw new Error("transaction must contain exactly one message");
  if (signatures.length === 0) throw new Error("transaction has no signatures");
  aminoValue(fields, 2, "transaction");
  const memo = aminoValue(fields, 4, "transaction", false);
  if (memo) aminoText(memo, "transaction memo");
  return { message: decodeAny(messages[0]), messageCount: messages.length };
}

function decodeAddPackage(value) {
  const fields = aminoFields(value, "add package", [1, 2, 3, 4]);
  const creator = aminoText(aminoValue(fields, 1, "add package"), "package creator");
  const packageBytes = aminoValue(fields, 2, "add package");
  const pkg = aminoFields(packageBytes, "package", [1, 2, 3, 4], [3]);
  const name = aminoText(aminoValue(pkg, 1, "package"), "package name");
  const path = aminoText(aminoValue(pkg, 2, "package"), "package path");
  const files = pkg.get(3) ?? [];
  if (files.length === 0 || files.length > MAX_PACKAGE_FILES) throw new Error("package file count is invalid");
  const decodedFiles = files.map((file, index) => {
    const entry = aminoFields(file, `package file ${index}`, [1, 2]);
    return {
      name: aminoText(aminoValue(entry, 1, `package file ${index}`), "package file name"),
      body: aminoText(aminoValue(entry, 2, `package file ${index}`), "package file body"),
    };
  });
  const names = decodedFiles.map((file) => file.name);
  if (new Set(names).size !== names.length) throw new Error("package contains duplicate files");
  if (!names.every((name, index) => index === 0 || names[index - 1] < name)) {
    throw new Error("package files are not sorted");
  }
  const send = aminoValue(fields, 3, "add package", false);
  return {
    creator,
    name,
    path,
    files: decodedFiles,
    send: send ? aminoText(send, "package send") : "",
    maxDeposit: aminoText(aminoValue(fields, 4, "add package"), "package max deposit"),
  };
}

function decodeCall(value) {
  const fields = aminoFields(value, "realm call", [1, 2, 3, 4, 5, 6], [6]);
  const args = (fields.get(6) ?? []).map((arg, index) => aminoText(arg, `call argument ${index}`));
  const maxDeposit = aminoValue(fields, 3, "realm call", false);
  return {
    caller: aminoText(aminoValue(fields, 1, "realm call"), "caller"),
    send: aminoValue(fields, 2, "realm call", false)
      ? aminoText(aminoValue(fields, 2, "realm call", false), "call send")
      : "",
    maxDeposit: maxDeposit ? aminoText(maxDeposit, "call max deposit") : "",
    pkgPath: aminoText(aminoValue(fields, 4, "realm call"), "call package path"),
    func: aminoText(aminoValue(fields, 5, "realm call"), "call function"),
    args,
  };
}

function normalizeRoot(value) {
  try {
    const parsed = new URL(value);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") throw new Error("protocol");
    return parsed.toString().replace(/\/+$/, "");
  } catch {
    fail("deployment rpcUrl is not a valid HTTP(S) URL");
  }
}

async function readJson(path) {
  try {
    return JSON.parse(await readFile(path, "utf8"));
  } catch (error) {
    fail(`cannot read ${path}: ${error.message}`);
  }
}

function validateTransaction(transaction, label) {
  if (!isObject(transaction)) fail(`${label} is not an object`);
  if (typeof transaction.hash !== "string" || !/^[A-Za-z0-9+/]{43}=$/.test(transaction.hash)) {
    fail(`${label} has an invalid base64 hash`);
  }
  const bytes = Buffer.from(transaction.hash, "base64");
  if (bytes.length !== 32 || bytes.toString("base64") !== transaction.hash) {
    fail(`${label} hash is not a canonical 32-byte base64 value`);
  }
  if (!isDecimal(transaction.height) || BigInt(transaction.height) === 0n) {
    fail(`${label} has an invalid height`);
  }
}

function validateConfig(config) {
  if (!isObject(config)) fail("deployment configuration is not an object");
  if (config.network !== "onyx-1") fail("deployment network must be onyx-1");
  normalizeRoot(config.rpcUrl);
  if (!isAddress(config.deployerAddress)) fail("deployment deployerAddress is invalid");

  const address = config.deployerAddress;
  if (config.packagePath !== `gno.land/p/${address}/vinalize`) {
    fail("deployment packagePath does not match the deployer");
  }
  if (config.realmPath !== `gno.land/r/${address}/vinalize`) {
    fail("deployment realmPath does not match the release");
  }
  if (config.feedPath !== `gno.land/r/${address}/feed`) {
    fail("deployment feedPath does not match the release");
  }
  if (config.hostPath !== `gno.land/r/${address}/vinalize_host`) {
    fail("deployment hostPath does not match the release");
  }
  if (config.resolverCounterPath !== `gno.land/r/${address}/resolver_counter`) {
    fail("deployment resolverCounterPath does not match the release");
  }
  if (
    typeof config.legacyCounterPath !== "string"
    || !config.legacyCounterPath.startsWith("gno.land/r/")
    || config.legacyCounterPath === config.resolverCounterPath
  ) {
    fail("deployment legacyCounterPath is invalid");
  }
  if (!Array.isArray(config.deploymentTransactions) || config.deploymentTransactions.length !== 5) {
    fail("deploymentTransactions must contain the package, feed, realm, host, and resolver counter deployments");
  }
  const deploymentOrder = [config.packagePath, config.feedPath, config.realmPath, config.hostPath, config.resolverCounterPath];
  if (!config.deploymentTransactions.every((transaction, index) => transaction?.path === deploymentOrder[index])) {
    fail("deploymentTransactions must deploy the package, feed, realm, host, and resolver counter in dependency order");
  }
  if (!Array.isArray(config.lifecycleTransactions) || config.lifecycleTransactions.length === 0) {
    fail("lifecycleTransactions must contain at least one transaction");
  }
  config.deploymentTransactions.forEach((transaction, index) => {
    validateTransaction(transaction, `deploymentTransactions[${index}]`);
    if (transaction.send !== undefined && (
      typeof transaction.send !== "string"
      || (transaction.send !== "" && !/^[1-9][0-9]*ugnot$/.test(transaction.send))
    )) {
      fail(`deploymentTransactions[${index}].send is invalid`);
    }
    if (typeof transaction.maxDeposit !== "string" || !/^[1-9][0-9]*ugnot$/.test(transaction.maxDeposit)) {
      fail(`deploymentTransactions[${index}].maxDeposit is invalid`);
    }
  });
  config.lifecycleTransactions.forEach((transaction, index) => {
    validateTransaction(transaction, `lifecycleTransactions[${index}]`);
    const call = transaction.call;
    if (!isObject(call) || !isAddress(call.caller) || typeof call.func !== "string" || call.func.length === 0) {
      fail(`lifecycleTransactions[${index}].call is invalid`);
    }
    if (!Array.isArray(call.args) || !call.args.every((arg) => typeof arg === "string")) {
      fail(`lifecycleTransactions[${index}].call.args is invalid`);
    }
    if (typeof call.send !== "string" || (call.send !== "" && !/^[1-9][0-9]*ugnot$/.test(call.send))) {
      fail(`lifecycleTransactions[${index}].call.send is invalid`);
    }
    if (call.pkgPath !== undefined && (typeof call.pkgPath !== "string" || !call.pkgPath.startsWith("gno.land/r/"))) {
      fail(`lifecycleTransactions[${index}].call.pkgPath is invalid`);
    }
    if (call.maxDeposit !== undefined && typeof call.maxDeposit !== "string") {
      fail(`lifecycleTransactions[${index}].call.maxDeposit is invalid`);
    }
  });
  const transactions = [...config.deploymentTransactions, ...config.lifecycleTransactions];
  const hashes = new Set();
  let previousHeight = 0n;
  for (const transaction of transactions) {
    if (hashes.has(transaction.hash)) fail(`duplicate transaction hash ${transaction.hash}`);
    hashes.add(transaction.hash);
    const height = BigInt(transaction.height);
    if (height <= previousHeight) fail("transaction heights must be strictly increasing");
    previousHeight = height;
  }
  if (typeof config.liveEvidence !== "string" || config.liveEvidence.length === 0) {
    fail("liveEvidence must name the recorded lifecycle evidence");
  }
}

async function requestJson(url, fetchImpl) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const response = await fetchImpl(url, {
      headers: { accept: "application/json" },
      signal: controller.signal,
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return await response.json();
  } finally {
    clearTimeout(timer);
  }
}

function decodeQeval(data) {
  if (typeof data !== "string" || data.length === 0) throw new Error("empty qeval data");
  let text = Buffer.from(data, "base64").toString("utf8").trim();
  for (let i = 0; i < 6; i += 1) {
    let changed = false;
    if (text.startsWith("(") && text.endsWith(")")) {
      text = text.slice(1, -1).trim();
      changed = true;
    }
    const quoted = text.match(/^"(?:[^"\\]|\\.)*"/);
    if (quoted) {
      text = JSON.parse(quoted[0]).trim();
      changed = true;
    }
    if (!changed) break;
  }
  return text;
}

function requireAbciSuccess(payload, label) {
  const base = payload?.result?.response?.ResponseBase;
  if (!isObject(base)) throw new Error(`${label}: missing ResponseBase`);
  const error = base.Error ?? base.error ?? null;
  const code = base.Code ?? base.code;
  if (error !== null || (code !== undefined && code !== 0 && code !== "0") || base.Log) {
    throw new Error(`${label}: ${error ?? base.Log ?? `code ${code}`}`);
  }
  return base;
}

function buildAbciUrl(root, path, data) {
  const encoded = Buffer.from(data, "utf8").toString("base64");
  return `${root}/abci_query?path=%22${encodeURIComponent(path)}%22&data=%22${encodeURIComponent(encoded)}%22`;
}

async function qevalJson(expression, root, realmPath, fetchImpl) {
  const payload = await requestJson(buildAbciUrl(root, "vm/qeval", `${realmPath}.${expression}`), fetchImpl);
  const base = requireAbciSuccess(payload, expression);
  const decoded = decodeQeval(base.Data);
  try {
    return JSON.parse(decoded);
  } catch {
    throw new Error(`${expression} is not valid JSON`);
  }
}

async function qfile(path, root, fetchImpl) {
  const payload = await requestJson(buildAbciUrl(root, "vm/qfile", path), fetchImpl);
  const base = requireAbciSuccess(payload, path);
  return Buffer.from(base.Data, "base64").toString("utf8");
}

async function verifyNetwork(root, fetchImpl) {
  const payload = await requestJson(`${root}/status`, fetchImpl);
  const network = payload?.result?.node_info?.network ?? null;
  const catchingUp = payload?.result?.sync_info?.catching_up ?? null;
  const rawHeight = payload?.result?.sync_info?.latest_block_height;
  const height = typeof rawHeight === "string" && DECIMAL.test(rawHeight) ? rawHeight : null;
  if (network !== "onyx-1") fail(`RPC network must be onyx-1, received ${network}`);
  if (catchingUp !== false) fail("RPC node is still catching up");
  if (height === null || BigInt(height) === 0n) fail("RPC latest block height is not positive");
  return { network, catchingUp, latestBlockHeight: height };
}

async function verifyDeploymentMessage(message, transaction, directory, repoRoot, deployer) {
  if (message.type !== "/vm.m_addpkg") {
    throw new Error(`expected /vm.m_addpkg, received ${message.type}`);
  }
  const pkg = decodeAddPackage(message.value);
  const path = transaction.path;
  if (pkg.creator !== deployer) {
    throw new Error("package creator does not match the configured deployer");
  }
  if (pkg.path !== path) throw new Error("package path does not match the configured deployment");
  if (pkg.name !== path.slice(path.lastIndexOf("/") + 1)) throw new Error("package name does not match its path");
  if (pkg.send !== (transaction.send ?? "")) throw new Error("package send does not match deployment evidence");
  if (pkg.maxDeposit !== transaction.maxDeposit) {
    throw new Error("package max deposit does not match deployment evidence");
  }

  const localFiles = (await readdir(join(repoRoot, directory)))
    .filter((file) => file.endsWith(".gno") || file === "gnomod.toml")
    .sort();
  const signedNames = pkg.files.map((file) => file.name);
  if (!isDeepStrictEqual(signedNames, localFiles)) {
    throw new Error(`signed source mismatch for ${path}: file list differs`);
  }
  for (const file of pkg.files) {
    const local = await readFile(join(repoRoot, directory, file.name));
    if (!Buffer.from(file.body, "utf8").equals(local)) {
      throw new Error(`signed source mismatch for ${path}/${file.name}`);
    }
  }
}

function verifyLifecycleMessage(message, transaction, defaultRealmPath) {
  if (message.type !== "/vm.m_call") {
    throw new Error(`expected /vm.m_call, received ${message.type}`);
  }
  const call = decodeCall(message.value);
  const expected = transaction.call;
  const expectedPath = expected.pkgPath ?? defaultRealmPath;
  if (call.caller !== expected.caller) throw new Error("realm caller does not match lifecycle evidence");
  if (call.pkgPath !== expectedPath) throw new Error("realm path does not match lifecycle evidence");
  if (call.func !== expected.func) throw new Error("realm function does not match lifecycle evidence");
  if (!isDeepStrictEqual(call.args, expected.args)) throw new Error("realm arguments do not match lifecycle evidence");
  if (call.send !== expected.send) throw new Error("realm send does not match lifecycle evidence");
  if (call.maxDeposit !== (expected.maxDeposit ?? "")) {
    throw new Error("realm max deposit does not match lifecycle evidence");
  }
}

async function verifyReceipts(config, repoRoot, root, fetchImpl) {
  const transactions = [...config.deploymentTransactions, ...config.lifecycleTransactions];
  for (const transaction of transactions) {
    const label = transaction.action ?? transaction.path;
    const hex = Buffer.from(transaction.hash, "base64").toString("hex");
    const payload = await requestJson(`${root}/tx?hash=0x${hex}`, fetchImpl);
    const receipt = payload?.result;
    if (!isObject(receipt)) fail(`transaction ${label} was not found`);
    if (receipt.hash !== transaction.hash) fail(`transaction ${label} returned a different hash`);
    if (receipt.height !== transaction.height) fail(`transaction ${label} returned a different height`);
    if (typeof receipt.tx !== "string" || receipt.tx.length === 0 || receipt.tx.length > Math.ceil(MAX_TX_BYTES / 3) * 4) {
      fail(`transaction ${label} is missing valid Amino transaction bytes`);
    }
    const bytes = Buffer.from(receipt.tx, "base64");
    if (bytes.length === 0 || bytes.length > MAX_TX_BYTES || bytes.toString("base64") !== receipt.tx) {
      fail(`transaction ${label} has malformed Amino transaction bytes`);
    }
    const actualHash = createHash("sha256").update(bytes).digest("base64");
    if (actualHash !== transaction.hash) fail(`transaction ${label} transaction hash does not match its bytes`);

    let decoded;
    try {
      decoded = decodeTransaction(bytes);
    } catch (error) {
      fail(`transaction ${label} has invalid Amino data: ${error.message}`);
    }
    const base = receipt.tx_result?.ResponseBase;
    const error = base?.Error ?? base?.error ?? null;
    const log = base?.Log ?? base?.log ?? "";
    const code = base?.Code ?? base?.code;
    const codeOk = code === undefined || code === 0 || code === "0";
    const entries = typeof log === "string" ? log.split(";") : [];
    const allSucceeded = entries.length === decoded.messageCount
      && entries.every((entry, index) => entry.startsWith(`msg:${index},success:true,`));
    if (error !== null || !codeOk || !allSucceeded) {
      fail(`transaction ${label} did not succeed`);
    }

    try {
      if (transaction.path) {
        const directory = transaction.path === config.packagePath ? "p/vinalize"
          : transaction.path === config.feedPath ? "r/feed"
          : transaction.path === config.realmPath ? "r/vinalize"
          : transaction.path === config.hostPath ? "examples/vinalize-host"
          : "examples/resolver-counter";
        await verifyDeploymentMessage(decoded.message, transaction, directory, repoRoot, config.deployerAddress);
      } else {
        verifyLifecycleMessage(decoded.message, transaction, config.realmPath);
      }
    } catch (verificationError) {
      fail(`transaction ${label} ${verificationError.message}`);
    }
  }
  return { verified: transactions.length };
}

async function verifySources(config, repoRoot, root, fetchImpl) {
  const modules = [
    { path: config.packagePath, directory: "p/vinalize", transaction: config.deploymentTransactions[0] },
    { path: config.feedPath, directory: "r/feed", transaction: config.deploymentTransactions[1] },
    { path: config.realmPath, directory: "r/vinalize", transaction: config.deploymentTransactions[2] },
    { path: config.hostPath, directory: "examples/vinalize-host", transaction: config.deploymentTransactions[3] },
    { path: config.resolverCounterPath, directory: "examples/resolver-counter", transaction: config.deploymentTransactions[4] },
  ];
  const digest = createHash("sha256");
  let fileCount = 0;

  for (const module of modules) {
    const remoteListing = (await qfile(module.path, root, fetchImpl)).trim();
    const remoteFiles = remoteListing ? remoteListing.split(/\r?\n/).sort() : [];
    const localFiles = (await readdir(join(repoRoot, module.directory)))
      .filter((file) => file.endsWith(".gno") || file === "gnomod.toml")
      .sort();
    if (!isDeepStrictEqual(remoteFiles, localFiles)) {
      fail(`source mismatch for ${module.path}: deployed file list differs`);
    }

    for (const file of localFiles) {
      const remoteSource = await qfile(`${module.path}/${file}`, root, fetchImpl);
      const localSource = await readFile(join(repoRoot, module.directory, file), "utf8");
      if (file.endsWith(".gno")) {
        if (remoteSource !== localSource) fail(`source mismatch for ${module.path}/${file}`);
        digest.update(`${module.path}/${file}\0${remoteSource}\0`);
        fileCount += 1;
      } else {
        const remoteBase = remoteSource.replace(/\r\n/g, "\n").trimEnd();
        const localBase = localSource.replace(/\r\n/g, "\n").trimEnd();
        const expected = `${localBase}\n\n[addpkg]\n  creator = "${config.deployerAddress}"\n  height = ${module.transaction.height}\n  max_deposit = "${module.transaction.maxDeposit}"`;
        if (remoteBase !== expected) fail(`source mismatch for ${module.path}/${file}`);
      }
    }
  }

  return { verified: modules.length, files: fileCount, sha256: digest.digest("hex") };
}

async function verifyWrappedGnotSource(repoRoot, root, fetchImpl) {
  const manifest = await readJson(join(repoRoot, "dependencies/wugnot.json"));
  if (!isObject(manifest) || manifest.path !== WRAPPED_GNOT_PATH) {
    fail("wrapped GNOT source manifest is invalid");
  }
  if (manifest.reviewedCommit !== "fc79041f4cd1a7b3ed4b316dc5ac14162eb78730") {
    fail("wrapped GNOT source manifest has an unexpected reviewed commit");
  }
  if (!isObject(manifest.files)) fail("wrapped GNOT source manifest has no files");
  const names = Object.keys(manifest.files).sort();
  if (names.length === 0 || !names.every((name) => name.endsWith(".gno"))) {
    fail("wrapped GNOT source manifest file list is invalid");
  }
  const remoteListing = (await qfile(WRAPPED_GNOT_PATH, root, fetchImpl)).trim().split(/\r?\n/).filter(Boolean).sort();
  const expectedListing = [...names, "gnomod.toml"].sort();
  if (!isDeepStrictEqual(remoteListing, expectedListing)) fail("wrapped GNOT deployed file list differs from the reviewed manifest");
  const digest = createHash("sha256");
  for (const name of names) {
    const source = await qfile(`${WRAPPED_GNOT_PATH}/${name}`, root, fetchImpl);
    const hash = createHash("sha256").update(source).digest("hex");
    if (!/^[0-9a-f]{64}$/.test(manifest.files[name]) || hash !== manifest.files[name]) {
      fail(`wrapped GNOT source hash mismatch for ${name}`);
    }
    digest.update(`${name}\0${hash}\0`);
  }
  return { path: WRAPPED_GNOT_PATH, reviewedCommit: manifest.reviewedCommit, files: names.length, sha256: digest.digest("hex") };
}

function requireMarket(market, index, label = "markets") {
  const at = `${label}[${index}]`;
  if (!isObject(market)) throw new Error(`${at} is not an object`);
  for (const field of ["id", "closeHeight", "yesPoolUgnot", "noPoolUgnot", "totalPoolUgnot"]) {
    if (!isDecimal(market[field])) throw new Error(`${at}.${field} is not a decimal string`);
  }
  if (typeof market.question !== "string" || market.question.length === 0) {
    throw new Error(`${at}.question is missing`);
  }
  if (!isAddress(market.creator)) throw new Error(`${at}.creator is not an address`);
  if (!MARKET_STATUSES.has(market.status)) throw new Error(`${at}.status is invalid`);
  if (!OUTCOMES.has(market.outcome)) throw new Error(`${at}.outcome is invalid`);
  if (!isCount(market.activityCount)) throw new Error(`${at}.activityCount is invalid`);
  const resolver = market.resolver;
  if (!isObject(resolver)) throw new Error(`${at}.resolver is missing`);
  if (!RESOLVER_KINDS.has(resolver.kind)) throw new Error(`${at}.resolver.kind is invalid`);
  if (typeof resolver.target !== "string") throw new Error(`${at}.resolver.target is invalid`);
  if (!isDecimal(resolver.targetAmount) || BigInt(resolver.targetAmount) < 0n || BigInt(resolver.targetAmount) > 9223372036854775807n) {
    throw new Error(`${at}.resolver.targetAmount is invalid`);
  }
  if (!RESOLVER_UNITS.has(resolver.unit)) throw new Error(`${at}.resolver.unit is invalid`);
  const shapes = {
    balance: { unit: "ugnot", target: "address", amount: "positive" },
    wrapped_balance: { unit: "wugnot", target: "address", amount: "positive" },
    supply: { unit: "ugnot", target: "none", amount: "positive" },
    wrapped_supply: { unit: "wugnot", target: "none", amount: "positive" },
    gov_passes: { unit: "gov", target: "proposal", amount: "zero" },
    gov_denied: { unit: "gov", target: "proposal", amount: "zero" },
    valset_count: { unit: "validators", target: "none", amount: "positive" },
    price_above: { unit: "scaled", target: "symbol", amount: "positive" },
    match_win: { unit: "outcome", target: "match", amount: "zero" },
    external_report: { unit: "report", target: "realm", amount: "zero" },
  };
  const shape = shapes[resolver.kind];
  if (resolver.unit !== shape.unit) throw new Error(`${at}.resolver.unit does not match its kind`);
  if (shape.amount === "positive" && BigInt(resolver.targetAmount) <= 0n) {
    throw new Error(`${at}.resolver.targetAmount is invalid`);
  }
  if (shape.amount === "zero" && resolver.targetAmount !== "0") {
    throw new Error(`${at}.resolver.targetAmount is invalid`);
  }
  const targetValid =
    shape.target === "address" ? isAddress(resolver.target)
    : shape.target === "none" ? resolver.target === ""
    : shape.target === "proposal" ? GOV_PROPOSAL_ID.test(resolver.target)
    : shape.target === "symbol" ? FEED_SYMBOL.test(resolver.target)
    : shape.target === "realm" ? isExternalResolverTarget(resolver.target)
    : FEED_MATCH_TARGET.test(resolver.target);
  if (!targetValid) throw new Error(`${at}.resolver.target does not match its kind`);
  if (resolver.kind === "external_report") {
    const external = market.external;
    if (
      !isObject(external)
      || external.resolver !== resolver.target
      || !EXTERNAL_REPORTED.has(external.reported)
    ) {
      throw new Error(`${at}.external is invalid`);
    }
  } else if (market.external !== undefined) {
    throw new Error(`${at}.external must be absent outside external_report`);
  }
  if (typeof resolver.description !== "string" || resolver.description.length === 0) {
    throw new Error(`${at}.resolver.description is missing`);
  }
  return market;
}

function validateMarkets(view, limit = MAX_MARKETS) {
  if (!isObject(view) || !Array.isArray(view.markets)) throw new Error("missing markets array");
  if (view.markets.length > limit) throw new Error(`markets may contain at most ${limit} entries`);
  return view.markets.map((market, index) => requireMarket(market, index));
}

function validateStats(view) {
  if (!isObject(view)) throw new Error("view is not an object");
  if (!isDecimal(view.totalVolumeUgnot)) throw new Error("totalVolumeUgnot is not a decimal string");
  for (const field of ["openMarkets", "resolvedMarkets", "totalBets"]) {
    if (!isCount(view[field])) throw new Error(`${field} is invalid`);
  }
  return view;
}

// Protocol counters only ever move forward, so a release proof holds as the
// realm takes new traffic. Equality here would date the evidence to its
// capture block and fail the moment anyone else placed a bet.
function requireStatsCovered(live, recorded, index) {
  for (const field of ["totalVolumeUgnot", "resolvedMarkets", "totalBets"]) {
    if (BigInt(live[field]) < BigInt(recorded[field])) {
      fail(`GetProtocolStatsJSON.${field} is below the recorded lifecycle at liveMarkets[${index}]`);
    }
  }
}

function validateLeaderboard(view, limit = LEADERBOARD_LIMIT) {
  if (!isObject(view) || !Array.isArray(view.entries)) throw new Error("missing entries array");
  if (view.entries.length > limit) throw new Error(`leaderboard may contain at most ${limit} entries`);
  view.entries.forEach((entry, index) => {
    const at = `entries[${index}]`;
    if (!isObject(entry)) throw new Error(`${at} is not an object`);
    if (!isCount(entry.rank) || entry.rank < 1) throw new Error(`${at}.rank is invalid`);
    if (!isAddress(entry.address)) throw new Error(`${at}.address is not an address`);
    if (!isSignedDecimal(entry.netUgnot)) throw new Error(`${at}.netUgnot is not a decimal string`);
  });
  return view.entries;
}

function validatePosition(view) {
  if (!isObject(view)) throw new Error("view is not an object");
  if (!isDecimal(view.marketId) || !isAddress(view.account)) throw new Error("position identity is invalid");
  if (!isDecimal(view.yesStakeUgnot) || !isDecimal(view.noStakeUgnot)) {
    throw new Error("position stake is invalid");
  }
  if (typeof view.claimed !== "boolean") throw new Error("position claimed flag is invalid");
  return view;
}

function validateActivity(view, limit = ACTIVITY_LIMIT) {
  if (!isObject(view) || !Array.isArray(view.activity)) throw new Error("missing activity array");
  if (view.activity.length > limit) throw new Error(`activity may contain at most ${limit} entries`);
  view.activity.forEach((entry, index) => {
    const at = `activity[${index}]`;
    if (!isObject(entry)) throw new Error(`${at} is not an object`);
    for (const field of ["id", "marketId", "stakeUgnot", "height"]) {
      if (!isDecimal(entry[field])) throw new Error(`${at}.${field} is not a decimal string`);
    }
    if (!isAddress(entry.bettor)) throw new Error(`${at}.bettor is not an address`);
    if (!SIDES.has(entry.side)) throw new Error(`${at}.side is invalid`);
  });
  return view.activity;
}

function requireMarketEvidence(expected, index) {
  if (!isObject(expected)) fail(`liveMarkets[${index}] is missing`);
  const market = {
    id: expected.marketId,
    question: expected.question,
    creator: expected.creator,
    closeHeight: expected.closeHeight,
    yesPoolUgnot: expected.yesPoolUgnot,
    noPoolUgnot: expected.noPoolUgnot,
    totalPoolUgnot: expected.totalPoolUgnot,
    status: expected.status,
    outcome: expected.outcome,
    resolver: expected.resolver,
    activityCount: expected.activityCount,
  };
  if (expected.resolver?.kind === "external_report") {
    market.external = expected.external;
  }
  try {
    requireMarket(market, index, "liveMarkets");
  } catch (error) {
    fail(`liveMarkets[${index}] is invalid: ${error.message}`);
  }
  if (!RESOLVER_KINDS.has(expected.resolverKind) || expected.resolverKind !== market.resolver.kind) {
    fail(`liveMarkets[${index}].resolverKind is invalid`);
  }
  if (expected.resolverKind === "external_report") {
    if (!isDecimal(expected.triggerThreshold)) {
      fail(`liveMarkets[${index}].triggerThreshold is invalid`);
    }
    if (expected.external?.reported !== expected.outcome) {
      fail(`liveMarkets[${index}] external report does not match the recorded outcome`);
    }
  }
  if (!OUTCOMES.has(expected.outcome) || expected.outcome === "unresolved") {
    fail(`liveMarkets[${index}].outcome is invalid`);
  }
  for (const field of [
    "marketId",
    "yesPoolUgnot",
    "noPoolUgnot",
    "totalPoolUgnot",
    "positionYesStakeUgnot",
    "positionNoStakeUgnot",
  ]) {
    if (!isDecimal(expected[field])) fail(`liveMarkets[${index}].${field} is invalid`);
  }
  if (!isAddress(expected.account)) fail(`liveMarkets[${index}].account is invalid`);
  if (!isCount(expected.activityCount) || typeof expected.claimed !== "boolean") {
    fail(`liveMarkets[${index}].activityCount or claimed is invalid`);
  }
  if (expected.claimed !== true) {
    fail(`liveMarkets[${index}].claimed must be true to prove the release claim`);
  }
  try {
    validateStats(expected.protocolStats);
    validatePosition({
      marketId: expected.marketId,
      account: expected.account,
      yesStakeUgnot: expected.positionYesStakeUgnot,
      noStakeUgnot: expected.positionNoStakeUgnot,
      claimed: expected.claimed,
    });
    validateActivity({ activity: expected.activity });
    validateActivity({ activity: expected.agentActivity });
  } catch (error) {
    fail(`liveMarkets[${index}] has invalid snapshots: ${error.message}`);
  }
  if (!isCount(expected.leaderboardEntries)) {
    fail(`liveMarkets[${index}].leaderboardEntries is invalid`);
  }
}

function validateLifecycleCoverage(config, expectedMarkets) {
  expectedMarkets.forEach((market, index) => requireMarketEvidence(market, index));
  // Market identifiers are assigned in creation order, so the evidence is only
  // reproducible as a run over an empty realm. The release claim is that every
  // resolver kind settled live, which a fixed market list cannot express.
  const expectedIds = expectedMarkets.map((_, index) => String(index + 1));
  if (!isDeepStrictEqual(expectedMarkets.map((market) => market.marketId), expectedIds)) {
    fail("liveMarkets must contain markets 1 through N in release order");
  }
  const recordedKinds = new Set(expectedMarkets.map((market) => market.resolverKind));
  const missingKinds = [...RESOLVER_KINDS].filter((kind) => !recordedKinds.has(kind));
  if (missingKinds.length > 0) {
    fail(`liveMarkets must cover every resolver kind, missing ${missingKinds.join(", ")}`);
  }
  // The external report lands after the shared close height, so its market has
  // to be the last one created and the last one settled.
  const last = expectedMarkets[expectedMarkets.length - 1];
  if (last.resolverKind !== "external_report") {
    fail("liveMarkets must end with the external_report market");
  }
  if (!isDeepStrictEqual(expectedMarkets.filter((market) => market.resolverKind === "external_report").map((market) => market.marketId), [last.marketId])) {
    fail("liveMarkets must hold exactly one external_report market");
  }

  const transactions = config.lifecycleTransactions;
  const expectedCount = 1 + expectedMarkets.reduce(
    (total, market) => total
      + 3
      + (market.outcome === "invalid" ? 1 : 2)
      + (market.resolverKind === "external_report" ? 2 : 0),
    0,
  );
  if (transactions.length !== expectedCount) {
    fail(`lifecycleTransactions must contain exactly ${expectedCount} transactions`);
  }

  const seed = transactions[0];
  if (
    seed.call.func !== "Deposit"
    || seed.call.pkgPath !== WRAPPED_GNOT_PATH
    || seed.call.caller !== config.deployerAddress
    || seed.call.send !== "1000000ugnot"
    || seed.call.args.length !== 0
    || seed.marketId !== undefined
  ) {
    fail("lifecycleTransactions[0] must be the wrapped GNOT Deposit seed");
  }

  let cursor = 1;
  function requireCall(marketId, func, args, send, overrides = {}) {
    const index = cursor;
    const transaction = transactions[cursor];
    cursor += 1;
    if (!transaction) fail(`lifecycleTransactions[${index}] is missing`);
    if (transaction.marketId !== marketId) {
      fail(`lifecycleTransactions[${index}] is not bound to market ${marketId}`);
    }
    const call = transaction.call;
    if (call.caller !== config.deployerAddress) {
      fail(`lifecycleTransactions[${index}] caller does not match release evidence`);
    }
    const expectedPath = overrides.pkgPath ?? config.realmPath;
    if ((call.pkgPath ?? config.realmPath) !== expectedPath) {
      fail(`lifecycleTransactions[${index}] path does not match the release`);
    }
    if (call.func !== func) {
      fail(`lifecycleTransactions[${index}] function does not match release evidence`);
    }
    if (!isDeepStrictEqual(call.args, args)) {
      fail(`lifecycleTransactions[${index}] ${func} arguments do not match liveMarkets`);
    }
    if (call.send !== send) {
      fail(`lifecycleTransactions[${index}] ${func} send does not match liveMarkets`);
    }
  }

  for (const market of expectedMarkets) {
    requireCall(market.marketId, "CreateMarket", [
      market.question,
      market.closeHeight,
      market.resolverKind,
      market.resolver.target,
      market.resolver.targetAmount,
    ], "");
  }

  for (const market of expectedMarkets) {
    if (BigInt(market.positionYesStakeUgnot) <= 0n) {
      fail(`liveMarkets market ${market.marketId} must include a YES stake`);
    }
    requireCall(market.marketId, "Bet", [market.marketId, "true"], `${market.positionYesStakeUgnot}ugnot`);
    if (market.outcome === "invalid") {
      if (market.positionNoStakeUgnot !== "0") {
        fail(`liveMarkets Invalid market ${market.marketId} must have no NO stake`);
      }
    } else {
      if (BigInt(market.positionNoStakeUgnot) <= 0n) {
        fail(`liveMarkets market ${market.marketId} must include a NO stake`);
      }
      requireCall(market.marketId, "Bet", [market.marketId, "false"], `${market.positionNoStakeUgnot}ugnot`);
    }
  }

  for (const market of expectedMarkets) {
    if (market.resolverKind === "external_report") {
      requireCall(market.marketId, "Increment", [], "", { pkgPath: config.legacyCounterPath });
      const triggerIndex = cursor;
      requireCall(market.marketId, "Trigger", [market.marketId, market.triggerThreshold], "", {
        pkgPath: config.resolverCounterPath,
      });
      const triggerHeight = transactions[triggerIndex].height;
      if (!isDecimal(triggerHeight) || BigInt(triggerHeight) < BigInt(market.closeHeight)) {
        fail(`lifecycleTransactions[${triggerIndex}] trigger height is before market ${market.marketId} closeHeight`);
      }
    }
    const settleIndex = cursor;
    requireCall(market.marketId, "Settle", [market.marketId], "");
    const settleHeight = transactions[settleIndex].height;
    if (!isDecimal(settleHeight) || BigInt(settleHeight) < BigInt(market.closeHeight)) {
      fail(`lifecycleTransactions[${settleIndex}] settlement height is before market ${market.marketId} closeHeight`);
    }
    const claimIndex = cursor;
    requireCall(market.marketId, "Claim", [market.marketId], "");
    const claimHeight = transactions[claimIndex].height;
    if (!isDecimal(claimHeight) || BigInt(claimHeight) < BigInt(settleHeight)) {
      fail(`lifecycleTransactions[${claimIndex}] claim height is before settlement`);
    }
  }

  if (cursor !== transactions.length) {
    fail("lifecycleTransactions contains calls outside the expected release sequence");
  }
}

async function readView(name, expression, validator, config, root, fetchImpl) {
  try {
    return validator(await qevalJson(expression, root, config.realmPath, fetchImpl));
  } catch (error) {
    fail(`${name} verification failed: ${error.message}`);
  }
}

async function verifyViews(config, expectedMarkets, root, fetchImpl) {
  const views = { markets: {} };
  const markets = await readView(
    "GetMarketsJSON",
    "GetMarketsJSON()",
    (view) => validateMarkets(view, MAX_MARKETS),
    config,
    root,
    fetchImpl,
  );
  views.GetMarketsJSON = { ok: true, markets: markets.length };

  const stats = await readView("GetProtocolStatsJSON", "GetProtocolStatsJSON()", validateStats, config, root, fetchImpl);
  views.GetProtocolStatsJSON = { ok: true, ...stats };

  const leaderboard = await readView(
    "GetLeaderboardJSON",
    `GetLeaderboardJSON(${LEADERBOARD_LIMIT})`,
    (view) => validateLeaderboard(view, LEADERBOARD_LIMIT),
    config,
    root,
    fetchImpl,
  );
  views.GetLeaderboardJSON = { ok: true, entries: leaderboard.length };

  for (let index = 0; index < expectedMarkets.length; index += 1) {
    const expected = expectedMarkets[index];
    requireMarketEvidence(expected, index);
    const marketId = expected.marketId;
    const account = expected.account;
    const listedMarket = markets.find((market) => market.id === marketId);
    if (!listedMarket) fail(`GetMarketsJSON does not contain market ${marketId}`);

    const market = await readView("GetMarketJSON", `GetMarketJSON(${marketId})`, (view) => requireMarket(view, 0, "market"), config, root, fetchImpl);
    if (!isDeepStrictEqual(market, listedMarket)) fail(`GetMarketJSON(${marketId}) does not match GetMarketsJSON`);
    if (market.resolver.kind !== expected.resolverKind) {
      fail(`GetMarketJSON(${marketId}) resolver.kind does not match liveMarkets.resolverKind`);
    }
    const expectedMarket = {
      id: expected.marketId,
      question: expected.question,
      creator: expected.creator,
      closeHeight: expected.closeHeight,
      yesPoolUgnot: expected.yesPoolUgnot,
      noPoolUgnot: expected.noPoolUgnot,
      totalPoolUgnot: expected.totalPoolUgnot,
      status: expected.status,
      outcome: expected.outcome,
      resolver: expected.resolver,
      activityCount: expected.activityCount,
    };
    if (expected.resolver.kind === "external_report") {
      expectedMarket.external = expected.external;
    }
    if (!isDeepStrictEqual(market, expectedMarket)) {
      fail(`GetMarketJSON(${marketId}) does not match liveMarkets[${index}] market fields`);
    }
    requireStatsCovered(stats, expected.protocolStats, index);
    if (leaderboard.length < expected.leaderboardEntries) {
      fail(`GetLeaderboardJSON holds ${leaderboard.length} entries, fewer than the ${expected.leaderboardEntries} recorded`);
    }

    const position = await readView(
      "GetPositionJSON",
      `GetPositionJSON(${marketId}, "${account}")`,
      validatePosition,
      config,
      root,
      fetchImpl,
    );
    const expectedPosition = {
      marketId,
      account,
      yesStakeUgnot: expected.positionYesStakeUgnot,
      noStakeUgnot: expected.positionNoStakeUgnot,
      claimed: expected.claimed,
    };
    if (!isDeepStrictEqual(position, expectedPosition)) {
      fail(`GetPositionJSON(${marketId}) does not match liveMarkets[${index}] position evidence`);
    }

    const activity = await readView(
      "GetActivityJSON",
      `GetActivityJSON(${marketId}, ${ACTIVITY_LIMIT})`,
      (view) => validateActivity(view, ACTIVITY_LIMIT),
      config,
      root,
      fetchImpl,
    );
    if (!isDeepStrictEqual(activity, expected.activity)) {
      fail(`GetActivityJSON(${marketId}) does not match liveMarkets[${index}].activity`);
    }

    const agentActivity = await readView(
      "GetAgentActivityJSON",
      `GetAgentActivityJSON("${account}", ${ACTIVITY_LIMIT})`,
      (view) => validateActivity(view, ACTIVITY_LIMIT),
      config,
      root,
      fetchImpl,
    );
    if (!isDeepStrictEqual(agentActivity, expected.agentActivity)) {
      fail(`GetAgentActivityJSON does not match liveMarkets[${index}].agentActivity`);
    }

    views.markets[marketId] = {
      GetMarketJSON: { ok: true, marketId, resolverKind: market.resolver.kind, outcome: market.outcome },
      GetPositionJSON: { ok: true, marketId, account },
      GetActivityJSON: { ok: true, activity: activity.length },
      GetAgentActivityJSON: { ok: true, activity: agentActivity.length },
    };
  }

  return views;
}

export async function verifyDeployment(options = {}) {
  const repoRoot = resolve(options.repoRoot ?? process.env.VINALIZE_REPO_ROOT ?? defaultRepoRoot);
  const configPath = resolve(options.configPath ?? process.env.VERDICT_DEPLOYMENT_CONFIG ?? join(repoRoot, "deployment/onyx.json"));
  const fetchImpl = options.fetchImpl ?? fetch;
  const config = await readJson(configPath);
  validateConfig(config);
  const root = normalizeRoot(config.rpcUrl);
  const evidencePath = resolve(repoRoot, config.liveEvidence);
  if (evidencePath !== resolve(repoRoot, "deployment/verification.json")) {
    fail("liveEvidence must reference deployment/verification.json");
  }
  const evidence = await readJson(evidencePath);
  const expectedMarkets = evidence?.liveMarkets;
  if (!Array.isArray(expectedMarkets) || expectedMarkets.length < RESOLVER_KINDS.size || expectedMarkets.length > MAX_MARKETS) {
    fail(`liveMarkets must hold between ${RESOLVER_KINDS.size} and ${MAX_MARKETS} release lifecycles`);
  }
  if (new Set(expectedMarkets.map((entry) => entry?.marketId)).size !== expectedMarkets.length) {
    fail("liveMarkets contains duplicate market IDs");
  }
  if (expectedMarkets.filter((entry) => entry?.outcome === "invalid").length !== 1) {
    fail("liveMarkets must contain exactly one Invalid refund");
  }
  validateLifecycleCoverage(config, expectedMarkets);

  const network = await verifyNetwork(root, fetchImpl);
  const receipts = await verifyReceipts(config, repoRoot, root, fetchImpl);
  const sources = await verifySources(config, repoRoot, root, fetchImpl);
  const wrappedGnot = await verifyWrappedGnotSource(repoRoot, root, fetchImpl);
  const views = await verifyViews(config, expectedMarkets, root, fetchImpl);

  return {
    ok: true,
    network: config.network,
    rpcUrl: config.rpcUrl,
    packagePath: config.packagePath,
    realmPath: config.realmPath,
    hostPath: config.hostPath,
    resolverCounterPath: config.resolverCounterPath,
    ...network,
    receipts,
    sources: { ...sources, wrappedGnot },
    views,
  };
}

const invokedPath = process.argv[1] ? resolve(process.argv[1]) : null;
if (invokedPath && import.meta.url === pathToFileURL(invokedPath).href) {
  verifyDeployment()
    .then(emit)
    .catch((error) => {
      if (error instanceof VerificationFailure) {
        emit({ ok: false, error: error.message, ...error.context });
        return;
      }
      emit({ ok: false, error: `unexpected failure: ${error.message}` });
    });
}
