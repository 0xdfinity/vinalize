import { BLOCK_SECONDS } from "@/lib/format";
import { MAX_INT64 } from "@/lib/math";
import { isRealmPath } from "@/lib/resolvers";
import type { RealmFunctionParam } from "@/lib/realm-explorer";

export const RESOLVER_COMPARISONS = ["==", "!=", ">=", "<=", "contains"] as const;
export type ResolverComparison = (typeof RESOLVER_COMPARISONS)[number];

const COMPARISON_PHRASE: Record<ResolverComparison, string> = {
  "==": "equals",
  "!=": "does not equal",
  ">=": "is at least",
  "<=": "is at most",
  contains: "contains",
};

/** The comparisons a return type supports. Strings add contains; numbers add order. */
export function comparisonsForReturnType(returnType: string): readonly ResolverComparison[] {
  if (returnType === "string" || returnType === "address") {
    return ["==", "!=", "contains"];
  }
  if (returnType === "bool") {
    return ["==", "!="];
  }
  if (returnType === "int" || returnType === "int64" || returnType === "uint64") {
    return ["==", "!=", ">=", "<="];
  }
  return ["=="];
}

export function isComparisonAllowed(returnType: string, comparison: ResolverComparison): boolean {
  return comparisonsForReturnType(returnType).includes(comparison);
}

/** Turns a realm path into a safe gno package name suffix, e.g. demo_game. */
export function resolverSlug(targetPath: string): string {
  const relative = targetPath.trim().replace(/^gno\.land\/[pr]\//, "");
  const slug = relative
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/_+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 40)
    .replace(/_+$/g, "");
  if (!/^[a-z0-9][a-z0-9_]*$/.test(slug)) {
    throw new Error("Realm path has no usable name");
  }
  return slug;
}

/**
 * The deployer base path: NEXT_PUBLIC_REALM_PATH without its final package
 * segment, whether that segment is vinalize or another name.
 */
export function deployerBasePath(realmPath: string): string | null {
  const trimmed = realmPath.trim().replace(/\/+$/, "");
  const base = trimmed.slice(0, trimmed.lastIndexOf("/"));
  if (!/^gno\.land\/r\/[a-z0-9_-]+$/.test(base)) {
    return null;
  }
  return base;
}

export function resolverPackagePath(base: string, slug: string): string {
  return `${base.replace(/\/+$/, "")}/resolver_${slug}`;
}

export type ResolverCodegenInput = {
  targetPath: string;
  getter: string;
  params: RealmFunctionParam[];
  args: string[];
  comparison: ResolverComparison;
  expectedValue: string;
  returnType: string;
  deployerBasePath: string;
  slug: string;
};

const MAX_UINT64 = 18_446_744_073_709_551_615n;
const MIN_INT64 = -MAX_INT64 - 1n;

/** Renders a user value as a gno literal for the given scalar type. */
export function renderGnoLiteral(type: string, raw: string): string {
  const value = raw.trim();
  if (type === "string" || type === "address") {
    if (value.length === 0) {
      throw new Error("Enter a value");
    }
    return JSON.stringify(value);
  }
  if (type === "bool") {
    if (value !== "true" && value !== "false") {
      throw new Error("Enter true or false");
    }
    return value;
  }
  const numeric = /^-?[0-9]+$/.test(value);
  if (!numeric) {
    throw new Error("Enter a whole number");
  }
  if (type === "uint64") {
    if (!/^[0-9]+$/.test(value)) {
      throw new Error("Enter a number of zero or more");
    }
    if (BigInt(value) > MAX_UINT64) {
      throw new Error("Enter a number a uint64 can hold");
    }
    return value;
  }
  if (type === "int" || type === "int64") {
    const number = BigInt(value);
    if (number > MAX_INT64 || number < MIN_INT64) {
      throw new Error("Enter a number an int64 can hold");
    }
  }
  return value;
}

function quotePlain(value: string): string {
  return JSON.stringify(value);
}

function callArgs(input: ResolverCodegenInput): string {
  return input.params
    .map((param, index) => renderGnoLiteral(param.type, input.args[index] ?? ""))
    .join(", ");
}

function condition(input: ResolverCodegenInput): string {
  const expected = renderGnoLiteral(input.returnType, input.expectedValue);
  if (input.comparison === "contains") {
    if (input.returnType !== "string") {
      throw new Error("Contains works only for string getters");
    }
    return `strings.Contains(value, ${expected})`;
  }
  if (!isComparisonAllowed(input.returnType, input.comparison)) {
    throw new Error("Comparison not allowed for this return type");
  }
  return `value ${input.comparison} ${expected}`;
}

function renderLine(input: ResolverCodegenInput): string {
  const args = input.params
    .map((param, index) => renderGnoLiteral(param.type, input.args[index] ?? ""))
    .join(", ");
  const expected =
    input.returnType === "string" || input.returnType === "address"
      ? quotePlain(input.expectedValue.trim())
      : input.expectedValue.trim();
  return `Reports YES when ${input.getter}(${args}) ${COMPARISON_PHRASE[input.comparison]} ${expected}.`;
}

/**
 * Pure generator for the resolver realm source. The output is the trust
 * surface: it is shown to the user verbatim before anything is signed.
 */
export function generateResolverCode(input: ResolverCodegenInput): string {
  if (!isRealmPath(input.targetPath)) {
    throw new Error("Enter a realm path like gno.land/r/demo/game");
  }
  if (!/^[A-Z][A-Za-z0-9_]*$/.test(input.getter)) {
    throw new Error("Pick an exported getter");
  }
  if (!/^gno\.land\/r\/[a-z0-9_-]+$/.test(input.deployerBasePath.trim())) {
    throw new Error("Deployer realm path is not configured");
  }
  if (!/^[a-z0-9][a-z0-9_]*$/.test(input.slug)) {
    throw new Error("Resolver name is not usable");
  }
  const call = callArgs(input);
  const when = condition(input);
  const importLines = [
    ...(input.comparison === "contains" ? ['\tstrings "strings"'] : []),
    `\tvinalize "${input.deployerBasePath.trim().replace(/\/+$/, "")}/vinalize"`,
    `\ttarget "${input.targetPath.trim()}"`,
  ].join("\n");

  return [
    `package resolver_${input.slug}`,
    "",
    "import (",
    importLines,
    ")",
    "",
    "func Trigger(cur realm, marketID uint64) {",
    `\tvalue := target.${input.getter}(${call})`,
    `\tif ${when} {`,
    '\t\tvinalize.Report(cross(cur), marketID, "yes")',
    "\t} else {",
    '\t\tvinalize.Report(cross(cur), marketID, "no")',
    "\t}",
    "}",
    "",
    "func Render(cur realm, marketID uint64) string {",
    `\treturn ${quotePlain(renderLine(input))}`,
    "}",
    "",
  ].join("\n");
}

export type ResolverDeployCommandInput = {
  packagePath: string;
  slug: string;
  rpcUrl: string;
  chainId: string;
};

/** The gnokey command that publishes the generated resolver package. */
export function resolverDeployCommand(input: ResolverDeployCommandInput): string {
  return [
    "gnokey maketx addpkg",
    `--pkgpath ${input.packagePath}`,
    `--pkgdir ./resolver_${input.slug}`,
    "--gas-wanted 5000000",
    '--send ""',
    "KEYNAME",
    `--remote ${input.rpcUrl.replace(/\/$/, "")}`,
    `--chainid ${input.chainId}`,
    "--broadcast",
  ].join(" ");
}

/**
 * Estimates the block height reached at targetTimeMs, given the height and
 * wall clock at estimation time. Returns null when the inputs are unusable.
 */
export function estimateCloseHeight(
  targetTimeMs: number,
  nowMs: number,
  currentHeight: bigint,
  blockSeconds: number = BLOCK_SECONDS,
): bigint | null {
  if (!Number.isFinite(targetTimeMs) || !Number.isFinite(nowMs) || currentHeight <= 0n) {
    return null;
  }
  const deltaSeconds = Math.max(0, (targetTimeMs - nowMs) / 1000);
  const deltaBlocks = Math.floor(deltaSeconds / Math.max(blockSeconds, 0.001));
  return currentHeight + BigInt(deltaBlocks);
}

/**
 * The wall clock a close height lands on, read back from the same cadence the
 * estimate uses. A question is written to the chain once and can never be
 * corrected, so it has to state the deadline the height will actually enforce.
 */
export function estimateCloseTime(
  height: bigint | null,
  currentHeight: bigint,
  nowMs: number,
  blockSeconds: number = BLOCK_SECONDS,
): number | null {
  if (height === null || height <= 0n || currentHeight <= 0n || !Number.isFinite(nowMs)) {
    return null;
  }
  return nowMs + Number(height - currentHeight) * Math.max(blockSeconds, 0.001) * 1000;
}
