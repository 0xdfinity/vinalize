"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Check, Copy, ExternalLink } from "lucide-react";
import { Dialog } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { RealmSearch } from "@/components/markets/realm-search";
import { queryKeys, useFeedPrice } from "@/hooks/use-markets";
import { useAdena, type WalletView } from "@/hooks/use-adena";
import { ADDRESS_FORMAT, config, FAUCET_URL } from "@/lib/config";
import { transactionErrorMessage } from "@/lib/errors";
import { BLOCK_SECONDS } from "@/lib/format";
import { feedPriceToInput } from "@/lib/feed";
import { MAX_INT64, parseGnotToUgnot } from "@/lib/math";
import { clubDisplay, clubName, splitMatchId } from "@/lib/match-id";
import { fixtureNamesLookup } from "@/lib/market";
import {
  CLOSE_PRESETS,
  COMPETITION_LABELS,
  FACT_OPTIONS,
  GOV_DIRECTIONS,
  MATCH_LEGS,
  TOPIC_OPTIONS,
  dateTimeLocalValue,
  draftQuestion,
  draftRule,
  legLabel,
  lintQuestion,
  wrappedAmountWords,
  type CreateTopic,
  type FactOption,
  type MarketDraft,
  type QuestionLintCode,
} from "@/lib/questions";
import {
  fetchRealmSource,
  packageExists,
  realmFunctionSignature,
  type RealmFunction,
} from "@/lib/realm-explorer";
import {
  comparisonsForReturnType,
  deployerBasePath,
  estimateCloseHeight,
  estimateCloseTime,
  generateResolverCode,
  isComparisonAllowed,
  renderGnoLiteral,
  resolverDeployCommand,
  resolverPackagePath,
  resolverSlug,
  type ResolverComparison,
} from "@/lib/resolver-codegen";
import {
  FEED_SYMBOLS,
  GOV_PROPOSAL_ID_MAX,
  VALSET_COUNT_MAX,
  formatFeedPrice,
  isGovProposalId,
  isFeedMatchId,
  isRealmPath,
  isValsetCount,
  usdToFeedUnits,
  type ResolverKind,
} from "@/lib/resolvers";
import { starterInput, type StarterBet } from "@/lib/starter-bets";

export type CreateMarketInput = {
  question: string;
  closeHeight: string;
  resolverKind: ResolverKind;
  target: string;
  threshold: bigint;
};

/** A fixture the creator can pick instead of typing an id. */
export type FixtureOption = {
  matchId: string;
  home: string;
  away: string;
  competition?: string;
  kickoffMs?: number;
};

type GovKind = "gov_passes" | "gov_denied";
type QueryClient = ReturnType<typeof useQueryClient>;

function marketArgs(input: CreateMarketInput): string[] {
  return [
    input.question.trim(),
    input.closeHeight.trim(),
    input.resolverKind,
    input.target.trim(),
    input.threshold.toString(),
  ];
}

async function refreshBoard(queryClient: QueryClient) {
  await Promise.all([
    queryClient.invalidateQueries({ queryKey: queryKeys.markets }),
    queryClient.invalidateQueries({ queryKey: queryKeys.stats }),
    queryClient.invalidateQueries({ queryKey: queryKeys.leaderboard(20) }),
  ]);
}

export function useCreateMarketAction() {
  const wallet = useAdena();
  const queryClient = useQueryClient();

  return useCallback(
    async (input: CreateMarketInput) => {
      const result = await wallet.call(
        { func: "CreateMarket", args: marketArgs(input) },
        "create",
      );
      await refreshBoard(queryClient);
      toast.success("Market created", { description: "Transaction submitted." });
      return result;
    },
    [wallet, queryClient],
  );
}

/**
 * A football fixture settles three ways, so it becomes three markets. They go out
 * as one transaction so the creator approves once instead of three times.
 */
export function useCreateMarketsAction() {
  const wallet = useAdena();
  const queryClient = useQueryClient();

  return useCallback(
    async (inputs: CreateMarketInput[]) => {
      const result = await wallet.callMany(
        inputs.map((input) => ({ func: "CreateMarket", args: marketArgs(input) })),
        "create",
      );
      await refreshBoard(queryClient);
      toast.success("Market created", {
        description:
          inputs.length === 1
            ? "Transaction submitted."
            : `${inputs.length} markets in one transaction.`,
      });
      return result;
    },
    [wallet, queryClient],
  );
}

export type CreateMarketDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  wallet: WalletView;
  currentHeight?: bigint;
  onCreate: (input: CreateMarketInput) => Promise<unknown>;
  /** One approval for several markets. */
  onCreateMany?: (inputs: CreateMarketInput[]) => Promise<unknown>;
  /** Prefills the form from a bet the visitor picked. */
  starter?: StarterBet | null;
  /** Deployer realm path. Defaults to NEXT_PUBLIC_REALM_PATH. */
  realmPath?: string;
  /** Upcoming fixtures, when the host page already has them. */
  fixtures?: FixtureOption[];
  fixturesStatus?: "loading" | "ready" | "error";
};

type FieldErrors = {
  question?: string;
  close?: string;
  target?: string;
  amount?: string;
  args?: string;
  expected?: string;
};

const EMPTY_EXTERNAL = {
  realmPathInput: "",
  realmFunctions: null as RealmFunction[] | null,
  loadedTargetPath: "",
  getter: null as RealmFunction | null,
  argValues: {} as Record<string, string>,
  comparison: "==" as ResolverComparison,
  expectedValue: "",
  /** A published resolver chosen whole, so no code is generated for it. */
  readyMade: null as string | null,
};

/**
 * The counter demo resolver is already published, so picking it needs no code
 * and no deploy step. It reads a counter realm and reports yes once the count
 * reaches the threshold passed to Trigger.
 */
export const COUNTER_RESOLVER_PATH =
  "gno.land/r/g15m4r7j2udel0ayxnvg77e5gesqjvqs4rna8plc/resolver_counter";

/** How often the publish step asks the chain whether the resolver package exists. */
const RESOLVER_CHECK_MS = 6000;

/**
 * Lint codes the dialog can prove from its own draft, so it refuses to submit
 * them. Everything else is shown quietly: a creator may know better than the
 * checker, but a wrong unit or a dateless deadline is never intentional.
 */
const BLOCKING_LINT: ReadonlySet<QuestionLintCode> = new Set([
  "unit_mismatch",
  "date_missing_year",
  "date_missing_utc",
]);

/** The chain answer for the resolver package the generated code would deploy. */
type ResolverCheckStatus = "checking" | "missing" | "found" | "error";

function factOption(value: FactOption) {
  return FACT_OPTIONS.find((candidate) => candidate.value === value) ?? FACT_OPTIONS[0];
}

/** A bool getter reads as yes or no, never as `== true`. */
function predicateWords(
  getter: RealmFunction | null,
  comparison: ResolverComparison,
  expected: string,
): string {
  if (!getter) return "yes";
  const value = expected.trim();
  if (getter.returnType === "bool" && comparison === "==") {
    return value === "false" ? "no" : "yes";
  }
  const quoted = getter.returnType === "string" || getter.returnType === "address";
  return `${comparison} ${quoted && value ? `"${value}"` : value || "?"}`;
}

/** `2026-12-06T13:00` in the browser's own clock, for a datetime-local field. */
function localDateTime(ms: number): string {
  const at = new Date(ms);
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}T${pad(
    at.getHours(),
  )}:${pad(at.getMinutes())}`;
}

/** A hand-typed close block, accepted only as the digits the chain needs. */
function parseCloseHeight(value: string): bigint | null {
  return /^[0-9]+$/.test(value) ? BigInt(value) : null;
}

/** Base units back to a plain GNOT figure for a prefilled field. */
function gnotWords(baseUnits: string): string {
  const value = BigInt(baseUnits || "0");
  const whole = value / 1_000_000n;
  const fraction = value % 1_000_000n;
  return fraction === 0n ? whole.toString() : `${whole}.${fraction.toString().padStart(6, "0")}`;
}

export function CreateMarketDialog({
  open,
  onOpenChange,
  wallet,
  currentHeight = 0n,
  onCreate,
  onCreateMany,
  starter = null,
  realmPath = config.realmPath,
  fixtures,
  fixturesStatus,
}: CreateMarketDialogProps) {
  const [topic, setTopic] = useState<CreateTopic>("price");
  const [symbol, setSymbol] = useState<string>(FEED_SYMBOLS[0]);
  const [priceUsd, setPriceUsd] = useState("");
  const [priceTouched, setPriceTouched] = useState(false);
  const [matchId, setMatchId] = useState("");
  const [manualFixture, setManualFixture] = useState(false);
  const [kickoffMs, setKickoffMs] = useState<number | null>(null);
  const [fact, setFact] = useState<FactOption>("my_balance");
  const [otherAddress, setOtherAddress] = useState("");
  const [amount, setAmount] = useState(factOption("my_balance").defaultAmount);
  const [govDirection, setGovDirection] = useState<GovKind>("gov_passes");
  const [proposal, setProposal] = useState("1");
  const [closeDate, setCloseDate] = useState(() => dateTimeLocalValue(60));
  const [heightOverride, setHeightOverride] = useState("");
  const [wordingOpen, setWordingOpen] = useState(false);
  const [questionOverride, setQuestionOverride] = useState("");
  const [errors, setErrors] = useState<FieldErrors>({});
  const [busy, setBusy] = useState(false);
  const [external, setExternal] = useState({ ...EMPTY_EXTERNAL });
  const [realmLoading, setRealmLoading] = useState(false);
  const [realmError, setRealmError] = useState<string | null>(null);
  const [copied, setCopied] = useState<"code" | "command" | null>(null);
  // The chain answer for a specific generated resolver, keyed by its code so an
  // edited code can never inherit an earlier "found".
  const [resolverCheck, setResolverCheck] = useState<{
    key: string;
    status: ResolverCheckStatus;
  } | null>(null);
  const [resolverCheckNonce, setResolverCheckNonce] = useState(0);
  // A realm read is async, so a slow answer for an old path must not land after
  // the creator has typed a different one.
  const realmRequestRef = useRef(0);
  // A chain check is async too, and only the newest one may write its answer.
  const resolverCheckRef = useRef(0);
  // A wallet prompt is async too, and a second press must not open a second one.
  const submittingRef = useRef(false);

  const isExternal = topic === "realm";
  const closeMs = closeDate ? new Date(closeDate).getTime() : Number.NaN;
  const hasCloseTime = Number.isFinite(closeMs);
  const estimatedHeight = hasCloseTime
    ? estimateCloseHeight(closeMs, Date.now(), currentHeight)
    : null;
  const effectiveHeight =
    heightOverride.trim() || (estimatedHeight ? estimatedHeight.toString() : "");
  // The deadline the chain will enforce, which is the only one the question may
  // name: a typed clock time and a hand-set block can disagree, and the height wins.
  const deadlineMs =
    estimateCloseTime(parseCloseHeight(effectiveHeight), currentHeight, Date.now()) ?? closeMs;
  const parsedParts = splitMatchId(matchId);
  const fixtureNames = fixtureNamesLookup(fixtures);
  const pickedNames = parsedParts ? fixtureNames?.(matchId.trim().toLowerCase()) ?? null : null;
  const hasFixtureList = (fixtures?.length ?? 0) > 0;

  // What the feed realm holds right now, so the level is chosen against the real
  // number instead of a remembered one. Empty symbol means the price topic is not
  // in play and the query stays off.
  const affected = useFeedPrice(open && topic === "price" ? symbol : "");

  // The live level fills the field until the creator types their own.
  useEffect(() => {
    if (affected.data && !priceTouched) {
      setPriceUsd(feedPriceToInput(affected.data.units));
    }
  }, [affected.data, priceTouched]);

  const activeBase = isExternal ? deployerBasePath(realmPath) : null;
  const activeSlug = isExternal ? safeSlug(external.loadedTargetPath) : null;
  const resolverPackage =
    isExternal && activeBase && activeSlug
      ? safePackagePath(activeBase, activeSlug)
      : null;
  const generatedCode = buildExternalCode();
  const deployCommand =
    resolverPackage && activeSlug
      ? safeDeployCommand(resolverPackage, activeSlug)
      : null;
  // Only a chain answer for the code currently on screen counts. Any edit that
  // changes the generated code changes the key, which drops the found state.
  const resolverCheckStatus: "idle" | ResolverCheckStatus = external.readyMade
    ? "found"
    : generatedCode && resolverCheck?.key === generatedCode
      ? resolverCheck.status
      : "idle";

  // While the publish step is on screen, ask the chain whether the resolver
  // package exists, every few seconds, until it does.
  useEffect(() => {
    if (!open || !isExternal || !generatedCode || !resolverPackage || !deployCommand) {
      return;
    }
    const code = generatedCode;
    const packagePath = resolverPackage;
    let cancelled = false;
    let timer: number | undefined;

    const check = async () => {
      const request = resolverCheckRef.current + 1;
      resolverCheckRef.current = request;
      setResolverCheck({ key: code, status: "checking" });
      try {
        const exists = await packageExists(config.rpcUrl, packagePath);
        if (cancelled || resolverCheckRef.current !== request) return;
        setResolverCheck({ key: code, status: exists ? "found" : "missing" });
        if (exists && timer !== undefined) {
          window.clearInterval(timer);
          timer = undefined;
        }
      } catch {
        if (cancelled || resolverCheckRef.current !== request) return;
        setResolverCheck({ key: code, status: "error" });
      }
    };

    void check();
    timer = window.setInterval(() => void check(), RESOLVER_CHECK_MS);
    return () => {
      cancelled = true;
      if (timer !== undefined) {
        window.clearInterval(timer);
      }
    };
  }, [open, isExternal, generatedCode, resolverPackage, deployCommand, resolverCheckNonce]);

  function safeSlug(path: string): string | null {
    try {
      return path ? resolverSlug(path) : null;
    } catch {
      return null;
    }
  }

  function safePackagePath(base: string, slug: string): string | null {
    try {
      return resolverPackagePath(base, slug);
    } catch {
      return null;
    }
  }

  function safeDeployCommand(packagePath: string, slug: string): string | null {
    try {
      return resolverDeployCommand({
        packagePath,
        slug,
        rpcUrl: config.rpcUrl,
        chainId: config.chainId,
      });
    } catch {
      return null;
    }
  }

  function buildExternalCode(): string | null {
    if (!isExternal || !external.getter || !activeBase || !activeSlug) {
      return null;
    }
    try {
      return generateResolverCode({
        targetPath: external.loadedTargetPath,
        getter: external.getter.name,
        params: external.getter.params,
        args: external.getter.params.map((param) => external.argValues[param.name] ?? ""),
        comparison: external.comparison,
        expectedValue: external.expectedValue,
        returnType: external.getter.returnType,
        deployerBasePath: activeBase,
        slug: activeSlug,
      });
    } catch {
      return null;
    }
  }

  /** The bets being written, in the words a bettor would read them. */
  function drafts(): MarketDraft[] {
    if (!Number.isFinite(deadlineMs)) return [];
    switch (topic) {
      case "price":
        return [{ kind: "price_above", symbol, priceUsd, closeMs: deadlineMs }];
      case "match": {
        const id = matchId.trim().toLowerCase();
        const names =
          pickedNames?.home && pickedNames.away
            ? { home: pickedNames.home, away: pickedNames.away }
            : undefined;
        return MATCH_LEGS.map((option) => ({
          kind: "match_win" as const,
          matchId: id,
          closeMs: deadlineMs,
          leg: option.leg,
          kickoffMs: pickedNames?.kickoffMs ?? kickoffMs ?? undefined,
          names,
        }));
      }
      case "fact": {
        if (fact === "gov") {
          return [{ kind: govDirection, proposalId: proposal.trim(), closeMs: deadlineMs }];
        }
        if (fact === "validators") {
          return [{ kind: "valset_count", amount: amount.trim(), closeMs: deadlineMs }];
        }
        if (fact === "wrapped_supply") {
          return [{ kind: fact, amount: amount.trim(), closeMs: deadlineMs }];
        }
        const wrapped = fact === "my_wrapped";
        return [{
          kind: wrapped ? "wrapped_balance" : "balance",
          target: (fact === "other_balance" ? otherAddress : (wallet.address ?? "")).trim(),
          ownWallet: fact !== "other_balance",
          amount: amount.trim(),
          closeMs: deadlineMs,
        }];
      }
      case "realm": {
        const target = external.readyMade ?? external.loadedTargetPath;
        if (!target) return [];
        return [{
          kind: "external_report",
          realmPath: target,
          predicate: external.readyMade
            ? "yes"
            : predicateWords(external.getter, external.comparison, external.expectedValue),
          closeMs: deadlineMs,
        }];
      }
    }
  }

  const previewDrafts = drafts();
  const previewQuestions = previewDrafts.map((draft) => draftQuestion(draft));
  const previewRule = previewDrafts[0] ? draftRule(previewDrafts[0]) : "";
  // The wording on screen is what will be stored, override included, so the
  // lint reads the same text the submit step validates. Two lines at most.
  const previewWording = previewQuestions.map((question) =>
    previewQuestions.length === 1 && questionOverride.trim() ? questionOverride.trim() : question,
  );
  const previewWarnings = (() => {
    const seen = new Map<QuestionLintCode, string>();
    previewDrafts.forEach((draft, index) => {
      for (const warning of lintQuestion(previewWording[index], draft)) {
        if (!seen.has(warning.code)) seen.set(warning.code, warning.message);
      }
    });
    return [...seen.values()].slice(0, 2);
  })();

  const seededRef = useRef<string | null>(null);
  useEffect(() => {
    if (!open) {
      seededRef.current = null;
      return;
    }
    if (!starter || seededRef.current === starter.id) {
      return;
    }
    seededRef.current = starter.id;
    const input = starterInput(starter, {
      currentHeight,
      walletAddress: wallet.address ?? "",
    });
    const blocksAhead =
      BigInt(input.closeHeight) > currentHeight ? BigInt(input.closeHeight) - currentHeight : 0n;
    const seededMs = Date.now() + Number(blocksAhead) * BLOCK_SECONDS * 1000;
    const amountWords =
      starter.resolverKind === "valset_count"
        ? starter.threshold
        : starter.resolverKind === "balance"
          ? gnotWords(starter.threshold)
          : starter.threshold;
    setTopic(starter.resolverKind === "external_report" ? "realm" : "fact");
    setFact(starter.resolverKind === "valset_count" ? "validators" : "my_balance");
    setAmount(amountWords);
    setOtherAddress("");
    setMatchId("");
    setKickoffMs(null);
    setManualFixture(false);
    setCloseDate(localDateTime(seededMs));
    setHeightOverride("");
    setQuestionOverride(input.question);
    setWordingOpen(true);
    setErrors({});
    setExternal({ ...EMPTY_EXTERNAL });
    setRealmError(null);
  }, [open, starter, currentHeight, wallet.address]);

  function selectTopic(next: CreateTopic) {
    if (next === topic) return;
    setTopic(next);
    setManualFixture(false);
    setErrors({});
    setQuestionOverride("");
    setWordingOpen(false);
    applyPreset(next === "match" ? 240 : next === "price" ? 60 : 1440);
  }

  function selectFact(next: FactOption) {
    setFact(next);
    setAmount(factOption(next).defaultAmount);
    setErrors({});
    setQuestionOverride("");
    setWordingOpen(false);
  }

  /** One fact choice; the same button serves the default list and Advanced. */
  function factButton(option: (typeof FACT_OPTIONS)[number]) {
    return (
      <button
        key={option.value}
        type="button"
        aria-pressed={fact === option.value}
        onClick={() => selectFact(option.value)}
        className={`min-h-9 rounded border px-3 text-xs ${
          fact === option.value
            ? "border-yes text-yes"
            : "border-line text-muted hover:border-muted hover:text-ink"
        }`}
      >
        {option.label}
      </button>
    );
  }

  function selectCoin(next: string) {
    setSymbol(next);
    setPriceUsd("");
    setPriceTouched(false);
    setErrors({});
  }

  function selectFixture(fixture: FixtureOption) {
    setMatchId(fixture.matchId);
    setKickoffMs(fixture.kickoffMs ?? null);
    if (typeof fixture.kickoffMs === "number" && fixture.kickoffMs - 60_000 > Date.now()) {
      // Betting stops before kickoff: after it, the result starts to be known.
      setCloseDate(localDateTime(fixture.kickoffMs - 60_000));
    }
    setHeightOverride("");
    setErrors({});
  }

  function applyPreset(minutes: number) {
    setCloseDate(dateTimeLocalValue(minutes));
    setHeightOverride("");
  }

  function patchExternal(update: Partial<typeof EMPTY_EXTERNAL>) {
    setExternal((current) => ({ ...current, ...update }));
  }

  /**
   * The generated code is the trust surface: any edit to an argument, the
   * comparison, or the expected value changes it, so the chain answer for the
   * old code no longer describes what would be deployed.
   */
  function patchGetterInput(update: Partial<typeof EMPTY_EXTERNAL>) {
    setExternal((current) => ({ ...current, ...update }));
  }

  async function loadRealm(pathInput?: string) {
    const path = (pathInput ?? external.realmPathInput).trim();
    const request = realmRequestRef.current + 1;
    realmRequestRef.current = request;
    setRealmError(null);
    if (!isRealmPath(path)) {
      resetRealm();
      setRealmLoading(false);
      setRealmError("Enter a realm path like gno.land/r/demo/game");
      return;
    }
    setRealmLoading(true);
    try {
      const source = await fetchRealmSource(config.rpcUrl, path);
      if (realmRequestRef.current !== request) return;
      patchExternal({
        ...EMPTY_EXTERNAL,
        realmPathInput: path,
        realmFunctions: source.functions,
        loadedTargetPath: source.path,
      });
    } catch (error) {
      if (realmRequestRef.current !== request) return;
      resetRealm();
      setRealmError(
        error instanceof Error && error.message ? error.message : "Can't reach the network",
      );
    } finally {
      if (realmRequestRef.current === request) {
        setRealmLoading(false);
      }
    }
  }

  /** A picked search result fills the path and runs the same load as the button. */
  function selectRealmFromSearch(path: string) {
    changeRealmPath(path);
    void loadRealm(path);
  }

  /**
   * Editing the path drops the realm that was loaded from the old one, so the
   * getter on screen always belongs to the path on screen.
   */
  function changeRealmPath(value: string) {
    realmRequestRef.current += 1;
    setRealmLoading(false);
    setRealmError(null);
    if (value.trim() !== external.loadedTargetPath) {
      resetRealm();
    }
    patchExternal({ realmPathInput: value });
  }

  function resetRealm() {
    patchExternal({
      realmFunctions: null,
      loadedTargetPath: "",
      getter: null,
      argValues: {},
      expectedValue: "",
      readyMade: null,
    });
  }

  function selectGetter(next: RealmFunction) {
    patchExternal({
      getter: next,
      comparison: comparisonsForReturnType(next.returnType)[0],
      expectedValue: next.returnType === "bool" ? "true" : "",
      argValues: {},
      readyMade: null,
    });
  }

  /** Picks the published counter resolver whole: target filled, no code generated. */
  function pickCounterResolver() {
    patchExternal({
      readyMade: COUNTER_RESOLVER_PATH,
      getter: null,
      argValues: {},
      expectedValue: "",
    });
  }

  async function copyText(kind: "code" | "command", text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(kind);
      window.setTimeout(() => setCopied((current) => (current === kind ? null : current)), 2000);
    } catch {
      toast.error("Copy the text from the box");
    }
  }

  function toInput(draft: MarketDraft, height: string, question: string): CreateMarketInput {
    switch (draft.kind) {
      case "price_above":
        return {
          question,
          closeHeight: height,
          resolverKind: "price_above",
          target: draft.symbol,
          threshold: usdToFeedUnits(draft.priceUsd) ?? 0n,
        };
      case "match_win":
        return {
          question,
          closeHeight: height,
          resolverKind: "match_win",
          target: `${draft.matchId}:${draft.leg}`,
          threshold: 0n,
        };
      case "balance":
        return {
          question,
          closeHeight: height,
          resolverKind: "balance",
          target: draft.target.trim(),
          threshold: parseGnotToUgnot(draft.amount) ?? 0n,
        };
      case "wrapped_balance":
        return {
          question,
          closeHeight: height,
          resolverKind: "wrapped_balance",
          target: draft.target.trim(),
          threshold: BigInt(draft.amount || "0"),
        };
      case "supply":
        return {
          question,
          closeHeight: height,
          resolverKind: "supply",
          target: "",
          // The draft already carries the base units the chain stores.
          threshold: /^[0-9]+$/.test(draft.amount) ? BigInt(draft.amount) : 0n,
        };
      case "wrapped_supply":
        return {
          question,
          closeHeight: height,
          resolverKind: "wrapped_supply",
          target: "",
          threshold: BigInt(draft.amount || "0"),
        };
      case "valset_count":
        return {
          question,
          closeHeight: height,
          resolverKind: "valset_count",
          target: "",
          threshold: BigInt(draft.amount || "0"),
        };
      case "gov_passes":
      case "gov_denied":
        return {
          question,
          closeHeight: height,
          resolverKind: draft.kind,
          target: draft.proposalId.trim(),
          threshold: 0n,
        };
      case "external_report":
        return {
          question,
          closeHeight: height,
          resolverKind: "external_report",
          target: external.readyMade ?? resolverPackage ?? "",
          threshold: 0n,
        };
    }
  }

  function validate(): CreateMarketInput[] | null {
    const next: FieldErrors = {};
    const built = drafts();

    if (built.length === 0) {
      next.close = hasCloseTime ? "Fill in the market first." : "Pick a date and time.";
      if (topic === "match" && (!parsedParts || !isFeedMatchId(matchId.trim().toLowerCase()))) {
        next.target = "Pick a fixture, or enter its code like epl-ars-che-2026-12-06.";
      }
      if (topic === "realm") {
        next.target = "Pick a realm, then the value you are betting on.";
      }
      setErrors(next);
      return null;
    }

    const parsedHeight = parseCloseHeight(effectiveHeight);
    if (parsedHeight === null || parsedHeight <= currentHeight || parsedHeight > MAX_INT64) {
      if (parsedHeight === null) {
        next.close = heightOverride.trim()
          ? "Enter the close block as a whole number."
          : currentHeight <= 0n
            ? "Set the exact block: the chain height is not available yet."
            : "Pick a time a few minutes from now or later.";
      } else if (parsedHeight <= currentHeight) {
        next.close = heightOverride.trim()
          ? "Enter a block height after the current block."
          : "Pick a time a few minutes from now or later.";
      } else {
        next.close = "Enter a smaller block height.";
      }
    }

    if (topic === "price") {
      const cents = usdToFeedUnits(priceUsd);
      if (cents === null) {
        next.amount = "Enter a price in dollars, like 40000 or 40000.50.";
      } else if (cents > MAX_INT64) {
        next.amount = "Enter a smaller price.";
      }
    }

    if (topic === "match" && (!parsedParts || !isFeedMatchId(matchId.trim().toLowerCase()))) {
      next.target = "Pick a fixture, or enter its code like epl-ars-che-2026-12-06.";
    }

    if (topic === "fact") {
      if (fact === "gov") {
        if (!isGovProposalId(proposal.trim())) {
          next.target = `Enter a GovDAO proposal number from 1 to ${GOV_PROPOSAL_ID_MAX}.`;
        }
      } else if (fact === "other_balance" && !ADDRESS_FORMAT.test(otherAddress.trim())) {
        next.target = "Enter the wallet address to settle against.";
      } else if ((fact === "my_balance" || fact === "my_wrapped") && !wallet.address) {
        next.target = "Connect the wallet whose balance settles this.";
      } else if (fact === "validators") {
        const count = BigInt(/^\d+$/.test(amount.trim()) ? amount.trim() : "0");
        if (!isValsetCount(count)) {
          next.amount = `Enter a validator count from 1 to ${VALSET_COUNT_MAX}.`;
        }
      } else if (fact === "wrapped_supply" || fact === "my_wrapped") {
        if (!/^[1-9][0-9]{0,18}$/.test(amount.trim())) {
          next.amount = "Enter a whole number of wugnot.";
        } else if (BigInt(amount.trim()) > MAX_INT64) {
          next.amount = "Enter a smaller number.";
        }
      } else {
        const ugnot = parseGnotToUgnot(amount);
        if (ugnot === null || ugnot <= 0n) {
          next.amount = "Enter an amount of GNOT above zero.";
        } else if (ugnot > MAX_INT64) {
          next.amount = "Enter a smaller amount.";
        }
      }
    }

    if (topic === "realm" && !external.readyMade) {
      const getter = external.getter;
      if (!getter || !resolverPackage || !activeSlug) {
        next.target = "Pick a realm, then the value you are betting on.";
      } else {
        for (const param of getter.params) {
          try {
            renderGnoLiteral(param.type, external.argValues[param.name] ?? "");
          } catch {
            next.args = `Enter a value for ${param.name}.`;
            break;
          }
        }
        try {
          renderGnoLiteral(getter.returnType, external.expectedValue);
        } catch (cause) {
          next.expected =
            cause instanceof Error && cause.message
              ? `${cause.message} for the expected value.`
              : "Enter the expected value.";
        }
        if (!isComparisonAllowed(getter.returnType, external.comparison)) {
          next.expected = "Pick a comparison the getter supports.";
        }
        if (resolverCheckStatus !== "found") {
          next.target = "Publish the resolver, then wait for the chain to find it.";
        }
      }
    }

    const questions = built.map((draft) => draftQuestion(draft));
    const override = questionOverride.trim();
    // A fixture writes three questions at once, so a rewrite would only name one
    // of them; the wording box is offered for a single market and applied there.
    const finalQuestions = questions.map((question) =>
      questions.length === 1 && override ? override : question,
    );
    if (finalQuestions.some((question) => question.length < 8 || question.length > 160)) {
      next.question = "Keep the question between 8 and 160 characters.";
    }
    if (!next.question) {
      // Only what the dialog can prove wrong blocks. Everything else stays a
      // visible warning the creator may knowingly keep.
      const blocking = finalQuestions
        .flatMap((question, index) => lintQuestion(question, built[index]))
        .find((warning) => BLOCKING_LINT.has(warning.code));
      if (blocking) {
        next.question = blocking.message;
      }
    }

    setErrors(next);
    if (Object.keys(next).length > 0) {
      return null;
    }

    return built.map((draft, index) => toInput(draft, effectiveHeight, finalQuestions[index]));
  }

  function resetForm() {
    setTopic("price");
    setSymbol(FEED_SYMBOLS[0]);
    setPriceUsd("");
    setPriceTouched(false);
    setMatchId("");
    setManualFixture(false);
    setKickoffMs(null);
    setFact("my_balance");
    setOtherAddress("");
    setAmount(factOption("my_balance").defaultAmount);
    setGovDirection("gov_passes");
    setProposal("1");
    setCloseDate(dateTimeLocalValue(60));
    setHeightOverride("");
    setQuestionOverride("");
    setWordingOpen(false);
    setErrors({});
    setExternal({ ...EMPTY_EXTERNAL });
    setRealmError(null);
    setCopied(null);
  }

  async function submit() {
    if (submittingRef.current) {
      return;
    }
    const inputs = validate();
    if (!inputs) {
      return;
    }
    submittingRef.current = true;
    setBusy(true);
    try {
      if (inputs.length === 1) {
        await onCreate(inputs[0]);
      } else if (onCreateMany) {
        await onCreateMany(inputs);
      } else {
        for (const input of inputs) {
          await onCreate(input);
        }
      }
      resetForm();
      onOpenChange(false);
    } catch (cause) {
      toast.error(transactionErrorMessage(cause, "create"));
    } finally {
      submittingRef.current = false;
      setBusy(false);
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title="Create a market"
      description="Pick what you are betting on and when it closes. The question writes itself."
    >
      <div className="space-y-5">
        <fieldset>
          <legend className="text-sm font-medium text-ink">What are you betting on?</legend>
          <div className="mt-2 grid gap-2 sm:grid-cols-2">
            {TOPIC_OPTIONS.map((option) => (
              <button
                key={option.value}
                type="button"
                aria-pressed={topic === option.value}
                onClick={() => selectTopic(option.value)}
                className={`min-h-16 rounded border px-3 py-2 text-left transition-colors ${
                  topic === option.value
                    ? "border-yes bg-page text-ink"
                    : "border-line text-muted hover:border-muted hover:text-ink"
                }`}
              >
                <span className="block text-sm font-medium">{option.label}</span>
                <span className="mt-0.5 block text-xs">{option.note}</span>
              </button>
            ))}
          </div>
        </fieldset>

        {topic === "price" ? (
          <section className="space-y-4" aria-label="Crypto price">
            <div>
              <p className="text-sm text-muted">Coin</p>
              <div className="mt-2 flex flex-wrap gap-2">
                {FEED_SYMBOLS.map((coin) => (
                  <button
                    key={coin}
                    type="button"
                    aria-pressed={symbol === coin}
                    onClick={() => selectCoin(coin)}
                    className={`min-h-9 rounded border px-3 font-mono text-xs ${
                      symbol === coin
                        ? "border-yes text-yes"
                        : "border-line text-muted hover:border-muted hover:text-ink"
                    }`}
                  >
                    {coin}
                  </button>
                ))}
              </div>
            </div>
            <div>
              <label htmlFor="price-level" className="text-sm text-muted">
                Price to beat
              </label>
              <div className="relative mt-1">
                <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 font-mono text-sm text-muted">
                  $
                </span>
                <Input
                  id="price-level"
                  inputMode="decimal"
                  value={priceUsd}
                  onChange={(event) => {
                    setPriceUsd(event.target.value);
                    setPriceTouched(true);
                  }}
                  placeholder={affected.data ? feedPriceToInput(affected.data.units) : "0"}
                  aria-invalid={Boolean(errors.amount)}
                  aria-describedby={errors.amount ? "price-error" : "price-hint"}
                  className="pl-7 font-mono tabular-nums"
                />
              </div>
              <p id="price-hint" className="mt-1 text-xs text-muted">
                {affected.data
                  ? `${symbol} is ${formatFeedPrice(affected.data.units)} now`
                  : affected.isPending
                    ? `Reading the ${symbol} price`
                    : `No live ${symbol} price yet, set your own level`}
              </p>
              {errors.amount ? (
                <p id="price-error" className="mt-1 text-xs text-no">
                  {errors.amount}
                </p>
              ) : null}
            </div>
          </section>
        ) : null}

        {topic === "match" ? (
          <section className="space-y-4" aria-label="Football match">
            {fixtures && fixtures.length > 0 ? (
              <div>
                <p className="text-sm text-muted">Who is playing</p>
                <ul className="mt-2 max-h-56 divide-y divide-line overflow-y-auto rounded border border-line">
                  {fixtures.map((fixture) => (
                    <li key={fixture.matchId}>
                      <button
                        type="button"
                        aria-pressed={matchId === fixture.matchId}
                        onClick={() => selectFixture(fixture)}
                        className={`flex w-full items-center justify-between gap-3 px-3 py-2 text-left text-sm ${
                          matchId === fixture.matchId
                            ? "bg-page text-ink"
                            : "text-muted hover:text-ink"
                        }`}
                      >
                        <span>
                          {clubDisplay(fixture.home ?? "")} vs {clubDisplay(fixture.away ?? "")}
                        </span>
                        <span className="shrink-0 font-mono text-xs">
                          {COMPETITION_LABELS[fixture.competition ?? ""] ??
                            fixture.competition ??
                            ""}
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
            {fixturesStatus === "loading" ? (
              <p className="text-xs text-muted">Loading fixtures</p>
            ) : null}
            {hasFixtureList && !manualFixture ? (
              <div>
                <p className="text-sm text-muted">Who will win?</p>
                <div className="mt-2 flex flex-wrap gap-2">
                  {MATCH_LEGS.map((option) => (
                    <span
                      key={option.leg}
                      className="inline-flex min-h-9 items-center rounded border border-line px-3 text-xs text-ink"
                    >
                      {option.label}
                    </span>
                  ))}
                </div>
                <p className="mt-2 text-xs text-muted">
                  A market for each, so a bettor picks one result.
                </p>
                <button
                  type="button"
                  onClick={() => setManualFixture(true)}
                  className="mt-3 text-xs text-muted underline-offset-4 hover:text-ink hover:underline"
                >
                  Not on the list? Enter the fixture code
                </button>
              </div>
            ) : null}
            {!hasFixtureList || manualFixture ? (
              <div>
                <label htmlFor="match-id" className="text-sm text-muted">
                  Fixture code
                </label>
                <Input
                  id="match-id"
                  value={matchId}
                  onChange={(event) => setMatchId(event.target.value.toLowerCase())}
                  placeholder="epl-ars-che-2026-12-06"
                  aria-invalid={Boolean(errors.target)}
                  aria-describedby={errors.target ? "match-error" : "match-hint"}
                  className="mt-1 font-mono"
                />
                <p id="match-hint" className="mt-1 text-xs text-muted">
                  {parsedParts
                    ? `${pickedNames?.home ?? clubName(parsedParts.home)} vs ${
                        pickedNames?.away ?? clubName(parsedParts.away)
                      }, ${
                        COMPETITION_LABELS[parsedParts.competition] ?? parsedParts.competition
                      }, ${parsedParts.date}`
                    : "Two clubs and the match day, like epl-ars-che-2026-12-06."}
                </p>
                {errors.target ? (
                  <p id="match-error" className="mt-1 text-xs text-no">
                    {errors.target}
                  </p>
                ) : null}
              </div>
            ) : null}
          </section>
        ) : null}

        {topic === "fact" ? (
          <section className="space-y-4" aria-label="On-chain fact">
            <div className="flex flex-wrap gap-2">
              {FACT_OPTIONS.filter((option) => option.group === "default").map(factButton)}
            </div>
            <details className="text-xs text-muted">
              <summary className="cursor-pointer">Advanced on-chain metrics</summary>
              <div className="mt-2 flex flex-wrap gap-2">
                {FACT_OPTIONS.filter((option) => option.group === "advanced").map(factButton)}
              </div>
              <p className="mt-2 leading-5">
                Wrapped amounts are wugnot, the token&apos;s base unit: 1 wugnot = 0.000001 GNOT.
              </p>
            </details>

            {fact === "other_balance" ? (
              <div>
                <label htmlFor="fact-address" className="text-sm text-muted">
                  Which wallet
                </label>
                <Input
                  id="fact-address"
                  value={otherAddress}
                  onChange={(event) => setOtherAddress(event.target.value)}
                  placeholder="g1..."
                  aria-invalid={Boolean(errors.target)}
                  aria-describedby={errors.target ? "fact-address-error" : undefined}
                  className="mt-1 font-mono"
                />
                {errors.target ? (
                  <p id="fact-address-error" className="mt-1 text-xs text-no">
                    {errors.target}
                  </p>
                ) : null}
              </div>
            ) : null}

            {fact === "gov" ? (
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label htmlFor="gov-proposal" className="text-sm text-muted">
                    Proposal number
                  </label>
                  <Input
                    id="gov-proposal"
                    inputMode="numeric"
                    value={proposal}
                    onChange={(event) => setProposal(event.target.value)}
                    aria-invalid={Boolean(errors.target)}
                    aria-describedby={errors.target ? "gov-proposal-error" : undefined}
                    className="mt-1 font-mono tabular-nums"
                  />
                </div>
                <div>
                  <label htmlFor="gov-direction" className="text-sm text-muted">
                    You win if it
                  </label>
                  <Select
                    id="gov-direction"
                    value={govDirection}
                    onChange={(event) => setGovDirection(event.target.value as GovKind)}
                    className="mt-1"
                  >
                    {GOV_DIRECTIONS.map((option) => (
                      <option key={option.value} value={option.value}>
                        {option.label}
                      </option>
                    ))}
                  </Select>
                </div>
                {errors.target ? (
                  <p id="gov-proposal-error" className="text-xs text-no">
                    {errors.target}
                  </p>
                ) : null}
              </div>
            ) : (
              <div>
                <label htmlFor="fact-amount" className="text-sm text-muted">
                  {factOption(fact).amountLabel}
                  {factOption(fact).unit ? ` (${factOption(fact).unit})` : ""}
                </label>
                <Input
                  id="fact-amount"
                  inputMode="numeric"
                  value={amount}
                  onChange={(event) => setAmount(event.target.value)}
                  placeholder={factOption(fact).defaultAmount}
                  aria-invalid={Boolean(
                    errors.amount ||
                      ((fact === "my_balance" || fact === "my_wrapped") && errors.target),
                  )}
                  aria-describedby={
                    errors.amount
                      ? "fact-amount-error"
                      : errors.target && (fact === "my_balance" || fact === "my_wrapped")
                        ? "fact-wallet-error"
                        : "fact-amount-hint"
                  }
                  className="mt-1 font-mono tabular-nums"
                />
                {errors.target && (fact === "my_balance" || fact === "my_wrapped") ? (
                  <p id="fact-wallet-error" className="mt-1 text-xs text-no">
                    {errors.target}
                  </p>
                ) : null}
                <p id="fact-amount-hint" className="mt-1 text-xs text-muted">
                  {fact === "validators"
                    ? `Up to ${VALSET_COUNT_MAX} validators.`
                    : factOption(fact).unit === "wugnot"
                      ? /^[0-9]+$/.test(amount.trim())
                        ? `Whole wugnot: ${wrappedAmountWords(amount)}.`
                        : "Whole wugnot. 1 wugnot = 0.000001 GNOT."
                      : "You need test GNOT in the wallet to bet."}
                </p>
                {factOption(fact).unit === "GNOT" ? (
                  <a
                    href={FAUCET_URL}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="mt-1 inline-flex items-center gap-1 text-xs text-yes hover:underline"
                  >
                    Claim test GNOT
                    <ExternalLink size={12} aria-hidden="true" />
                  </a>
                ) : null}
                {errors.amount ? (
                  <p id="fact-amount-error" className="mt-1 text-xs text-no">
                    {errors.amount}
                  </p>
                ) : null}
              </div>
            )}
          </section>
        ) : null}

        {isExternal ? (
          <section aria-label="Any realm" className="space-y-4 rounded border border-line p-4">
            <p className="text-sm text-muted">
              Any realm that publishes a value can settle a market. Name the realm, then the answer
              you are betting on.
            </p>
            <ul className="space-y-2 border-y border-line py-3 text-xs leading-5 text-muted">
              <li>
                <span className="text-ink">Only your resolver can report.</span> Its path is pinned
                at creation, and Vinalize rejects a report from anywhere else.
              </li>
              <li>
                <span className="text-ink">Anyone can settle after the close block.</span> The first
                valid yes or no report decides the outcome.
              </li>
              <li>
                <span className="text-ink">No report means a full refund.</span> Settlement marks
                the market invalid and returns every stake.
              </li>
            </ul>
            <div className="space-y-2">
              <RealmSearch onSelect={selectRealmFromSearch} />
              <label htmlFor="external-realm-path" className="text-sm text-muted">
                Realm path
              </label>
              <div className="flex gap-2">
                <Input
                  id="external-realm-path"
                  value={external.realmPathInput}
                  onChange={(event) => changeRealmPath(event.target.value)}
                  placeholder="gno.land/r/demo/game"
                  aria-invalid={Boolean(realmError)}
                  aria-describedby={realmError ? "external-realm-error" : undefined}
                  className="font-mono"
                />
                <Button
                  variant="secondary"
                  onClick={() => void loadRealm()}
                  disabled={realmLoading}
                  aria-busy={realmLoading}
                >
                  {realmLoading ? "Loading realm" : "Load realm"}
                </Button>
              </div>
              {realmError ? (
                <p id="external-realm-error" className="text-xs text-no">
                  {realmError}
                </p>
              ) : null}
              {external.realmFunctions && external.realmFunctions.length === 0 ? (
                <p className="text-xs text-muted">This realm has no plain value to read yet.</p>
              ) : null}
              {external.realmFunctions && external.realmFunctions.length > 0 ? (
                <ul className="divide-y divide-line rounded border border-line">
                  {external.realmFunctions.map((fn) => (
                    <li key={realmFunctionSignature(fn)}>
                      <button
                        type="button"
                        onClick={() => selectGetter(fn)}
                        aria-pressed={Boolean(
                          external.getter &&
                            realmFunctionSignature(external.getter) === realmFunctionSignature(fn),
                        )}
                        className="flex w-full items-center justify-between gap-4 px-3 py-2 text-left text-sm hover:bg-page"
                      >
                        <span className="font-mono">{realmFunctionSignature(fn)}</span>
                        <span className="font-mono text-xs text-muted">{fn.returnType}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              ) : null}
              {errors.target ? <p className="text-xs text-no">{errors.target}</p> : null}
            </div>

            {external.loadedTargetPath !== COUNTER_RESOLVER_PATH ? (
              <div className="rounded border border-line px-3 py-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-sm text-ink">Demo resolver (counter)</p>
                    <p className="mt-0.5 text-xs leading-5 text-muted">
                      A demo, not a ready-made rule: whoever triggers it chooses the threshold, so
                      the market text does not bind the outcome. It reports yes when the counter is
                      at least that number.
                    </p>
                  </div>
                  {external.readyMade === COUNTER_RESOLVER_PATH ? (
                    <p className="inline-flex shrink-0 items-center gap-1 text-xs text-yes">
                      <Check size={14} aria-hidden="true" />
                      Found on chain
                    </p>
                  ) : (
                    <Button variant="secondary" onClick={pickCounterResolver}>
                      Use resolver
                    </Button>
                  )}
                </div>
                {external.readyMade ? (
                  <p className="mt-2 truncate font-mono text-xs text-ink">{external.readyMade}</p>
                ) : null}
              </div>
            ) : null}

            {external.getter ? (
              <div className="space-y-3">
                {external.getter.params.map((param) => (
                  <div key={param.name}>
                    <label htmlFor={`external-arg-${param.name}`} className="text-sm text-muted">
                      {param.name} ({param.type})
                    </label>
                    <Input
                      id={`external-arg-${param.name}`}
                      value={external.argValues[param.name] ?? ""}
                      onChange={(event) =>
                        patchGetterInput({
                          argValues: { ...external.argValues, [param.name]: event.target.value },
                        })
                      }
                      aria-invalid={Boolean(errors.args)}
                      aria-describedby={errors.args ? "external-args-error" : undefined}
                      className="font-mono"
                    />
                  </div>
                ))}
                {errors.args ? (
                  <p id="external-args-error" className="text-xs text-no">
                    {errors.args}
                  </p>
                ) : null}

                <div className="grid gap-3 sm:grid-cols-2">
                  <div>
                    <label htmlFor="external-comparison" className="text-sm text-muted">
                      Comparison
                    </label>
                    <Select
                      id="external-comparison"
                      value={external.comparison}
                      onChange={(event) =>
                        patchGetterInput({ comparison: event.target.value as ResolverComparison })
                      }
                    >
                      {comparisonsForReturnType(external.getter.returnType).map((option) => (
                        <option key={option} value={option}>
                          {option}
                        </option>
                      ))}
                    </Select>
                  </div>
                  <div>
                    <label htmlFor="external-expected" className="text-sm text-muted">
                      Expected value
                    </label>
                    <Input
                      id="external-expected"
                      value={external.expectedValue}
                      onChange={(event) => patchGetterInput({ expectedValue: event.target.value })}
                      aria-invalid={Boolean(errors.expected)}
                      aria-describedby={errors.expected ? "external-expected-error" : undefined}
                      className="font-mono"
                    />
                  </div>
                </div>
                {errors.expected ? (
                  <p id="external-expected-error" className="text-xs text-no">
                    {errors.expected}
                  </p>
                ) : null}

                {generatedCode ? (
                  <div>
                    <div className="flex items-center justify-between">
                      <p className="text-xs text-muted">Resolver code</p>
                      <Button
                        variant="secondary"
                        onClick={() => void copyText("code", generatedCode)}
                      >
                        {copied === "code" ? (
                          <Check size={14} aria-hidden="true" />
                        ) : (
                          <Copy size={14} aria-hidden="true" />
                        )}
                        {copied === "code" ? "Copied" : "Copy code"}
                      </Button>
                    </div>
                    <pre
                      tabIndex={0}
                      aria-label="Generated resolver code"
                      className="mt-1 max-h-72 overflow-auto rounded border border-line bg-page p-3 font-mono text-xs leading-5 text-ink"
                    >
                      {generatedCode}
                    </pre>
                  </div>
                ) : null}
              </div>
            ) : null}

            {generatedCode && resolverPackage && deployCommand && activeSlug ? (
              <div className="space-y-2">
                <p className="text-xs text-muted">Publish the resolver</p>
                <p className="font-mono text-xs text-ink">{resolverPackage}</p>
                <p className="text-xs text-muted">
                  Save the code as resolver_{activeSlug}.gno in a folder named resolver_
                  {activeSlug}. Run the command with your own key name instead of KEYNAME, then
                  wait for the chain to find it.
                </p>
                <p className="text-xs text-muted">
                  Publishing is permanent: a Gno package path cannot be edited once it is live.
                  Review the code above first.
                </p>
                <div className="flex items-center justify-between">
                  <p className="text-xs text-muted">Deploy command</p>
                  <Button variant="secondary" onClick={() => void copyText("command", deployCommand)}>
                    {copied === "command" ? (
                      <Check size={14} aria-hidden="true" />
                    ) : (
                      <Copy size={14} aria-hidden="true" />
                    )}
                    {copied === "command" ? "Copied" : "Copy command"}
                  </Button>
                </div>
                <pre
                  tabIndex={0}
                  aria-label="Deploy command"
                  className="overflow-x-auto rounded border border-line bg-page p-3 font-mono text-xs leading-5 text-ink"
                >
                  {deployCommand}
                </pre>
                <div className="flex flex-wrap items-center gap-2" aria-live="polite">
                  {resolverCheckStatus === "found" ? (
                    <p className="text-xs text-yes">Found on chain</p>
                  ) : (
                    <>
                      <p
                        className={`text-xs ${
                          resolverCheckStatus === "error" ? "text-no" : "text-muted"
                        }`}
                      >
                        {resolverCheckStatus === "checking"
                          ? "Checking the chain"
                          : resolverCheckStatus === "error"
                            ? "Can't reach the chain"
                            : "Not published yet"}
                      </p>
                      <Button
                        variant="secondary"
                        onClick={() => setResolverCheckNonce((value) => value + 1)}
                        disabled={resolverCheckStatus === "checking"}
                      >
                        Check again
                      </Button>
                    </>
                  )}
                </div>
              </div>
            ) : null}
          </section>
        ) : null}

        <section aria-label="Close time" className="space-y-2">
          <p className="text-sm font-medium text-ink">When does it close?</p>
          <div className="flex flex-wrap gap-2">
            {CLOSE_PRESETS.map((preset) => (
              <button
                key={preset.label}
                type="button"
                onClick={() => applyPreset(preset.minutes)}
                className="min-h-9 rounded border border-line px-3 text-xs text-muted hover:border-muted hover:text-ink"
              >
                {preset.label}
              </button>
            ))}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <label htmlFor="close-date" className="text-sm text-muted">
              Or pick an exact time
            </label>
            <Input
              id="close-date"
              type="datetime-local"
              value={closeDate}
              onChange={(event) => {
                setCloseDate(event.target.value);
                setHeightOverride("");
              }}
              aria-invalid={Boolean(errors.close)}
              aria-describedby={errors.close ? "close-error" : undefined}
              className="max-w-64 font-mono"
            />
          </div>
          {errors.close ? <p id="close-error" className="text-xs text-no">{errors.close}</p> : null}
          <details className="text-xs text-muted">
            <summary>Set the exact block instead</summary>
            <div className="mt-2">
              <label htmlFor="close-height" className="sr-only">
                Close block
              </label>
              <Input
                id="close-height"
                inputMode="numeric"
                value={heightOverride}
                onChange={(event) => setHeightOverride(event.target.value)}
                placeholder={estimatedHeight ? estimatedHeight.toString() : "1700000"}
                className="max-w-48 font-mono tabular-nums"
              />
            </div>
          </details>
        </section>

        {previewQuestions.length > 0 ? (
          <section aria-label="Preview" className="rounded border border-line bg-page p-4">
            {previewQuestions.length > 1 ? (
              <>
                <p className="text-xs text-muted">
                  {previewQuestions.length} markets, one approval
                </p>
                <ul className="mt-2 space-y-2 text-sm leading-6 text-ink">
                  {previewDrafts.map((draft, index) => (
                    <li
                      key={`${index}-${previewQuestions[index]}`}
                      className="flex flex-wrap items-baseline gap-2"
                    >
                      {draft.kind === "match_win" ? (
                        <span className="shrink-0 rounded bg-surface px-1.5 py-0.5 font-mono text-[11px] text-muted">
                          {legLabel(draft.leg)}
                        </span>
                      ) : null}
                      <span>{previewQuestions[index]}</span>
                    </li>
                  ))}
                </ul>
              </>
            ) : (
              <>
                {wordingOpen ? (
                  <label htmlFor="market-question" className="text-xs text-muted">
                    Your market reads
                  </label>
                ) : (
                  <p className="text-xs text-muted">Your market reads</p>
                )}
                {wordingOpen ? (
                  <Input
                    id="market-question"
                    value={questionOverride || previewQuestions[0]}
                    onChange={(event) => setQuestionOverride(event.target.value)}
                    aria-invalid={Boolean(errors.question)}
                    className="mt-2"
                  />
                ) : (
                  <p data-testid="market-question" className="mt-2 text-base font-medium leading-6 text-ink">
                    {previewQuestions[0]}
                  </p>
                )}
                <button
                  type="button"
                  onClick={() => {
                    // Leaving the box means using the composed wording again,
                    // so a stale rewrite cannot be submitted unseen.
                    if (wordingOpen) setQuestionOverride("");
                    setWordingOpen((current) => !current);
                  }}
                  className="mt-2 text-xs text-yes hover:underline"
                >
                  {wordingOpen ? "Use the wording above" : "Change the wording"}
                </button>
              </>
            )}
            {errors.question ? (
              <p className="mt-1 text-xs text-no">{errors.question}</p>
            ) : null}
            {previewRule ? (
              <p className="mt-3 text-xs leading-5 text-muted">{previewRule}</p>
            ) : null}
            {previewWarnings.length > 0 ? (
              <ul
                aria-label="Question checks"
                className="mt-2 space-y-1 border-t border-line pt-2 text-xs leading-5 text-muted"
              >
                {previewWarnings.map((warning) => (
                  <li key={warning}>{warning}</li>
                ))}
              </ul>
            ) : null}
          </section>
        ) : null}

        <div className="flex flex-wrap items-center justify-end gap-2 border-t border-line pt-4">
          {wallet.message ? <p className="mr-auto text-xs text-no">{wallet.message}</p> : null}
          <Button variant="secondary" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          {wallet.status === "unavailable" ? (
            <a
              href="https://adena.app"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex min-h-11 items-center rounded bg-ink px-4 text-sm font-medium text-page"
            >
              Install Adena
            </a>
          ) : wallet.status === "connected" ? (
            <Button onClick={() => void submit()} disabled={busy} aria-busy={busy}>
              {busy ? "Waiting for Adena" : "Create market"}
            </Button>
          ) : (
            <Button onClick={() => void wallet.connect()}>Connect Adena</Button>
          )}
        </div>
      </div>
    </Dialog>
  );
}
