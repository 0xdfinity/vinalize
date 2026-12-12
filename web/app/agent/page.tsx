"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Check, Copy, ExternalLink } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { useAgentActivity } from "@/hooks/use-markets";
import {
  agentStartPrompt,
  cardUrlOf,
  onboardingPath,
  realmLabelOf,
  siteUrlOf,
} from "@/lib/agent-onboarding";
import { ADDRESS_FORMAT, config, FAUCET_URL, gnowebRealmUrl } from "@/lib/config";
import { formatAmountWithUnit, formatBlock, truncateAddress } from "@/lib/format";

const GUARDRAILS = [
  "You authorize the wallet session, and you can revoke it.",
  "Every bet is simulated and checked against the policy before it is sent.",
  "One bet per run.",
  "The agent never asks for a private key or password.",
];

export default function AgentPage() {
  const [servedOrigin, setServedOrigin] = useState("");
  const [copied, setCopied] = useState(false);
  const [blocked, setBlocked] = useState(false);
  const promptRef = useRef<HTMLPreElement>(null);
  const [lookup, setLookup] = useState("");
  const [lookupError, setLookupError] = useState<string | null>(null);
  const [agentAddress, setAgentAddress] = useState(config.agentAddress);
  const activityQuery = useAgentActivity(agentAddress, 50);
  const activities = activityQuery.data ?? [];
  const siteUrl = siteUrlOf(config.siteUrl, servedOrigin);
  const cardUrl = cardUrlOf(config.siteUrl, servedOrigin);
  const cardHref = cardUrl === "" ? onboardingPath : cardUrl;
  const realmLabel = realmLabelOf(config.realmPath);
  const prompt = agentStartPrompt({
    siteUrl,
    rpcUrl: config.rpcUrl,
    chainId: config.chainId,
    realmPath: config.realmPath,
    faucetUrl: FAUCET_URL,
  });

  useEffect(() => setServedOrigin(window.location.origin), []);

  function submitLookup() {
    const value = lookup.trim();
    if (!ADDRESS_FORMAT.test(value)) {
      setLookupError("Not a wallet address");
      return;
    }
    setLookupError(null);
    setAgentAddress(value);
  }

  function selectPrompt() {
    const node = promptRef.current;
    const selection = window.getSelection?.();
    if (!node || !selection) {
      return;
    }
    const range = document.createRange();
    range.selectNodeContents(node);
    selection.removeAllRanges();
    selection.addRange(range);
  }

  async function copyPrompt() {
    try {
      await navigator.clipboard.writeText(prompt);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      setBlocked(true);
      selectPrompt();
      window.setTimeout(() => setBlocked(false), 4000);
    }
  }

  const activityStatus = !config.isConfigured
    ? "error"
    : activityQuery.isError
      ? "error"
      : activityQuery.isPending
        ? "loading"
        : "ready";

  return (
    <div className="grid gap-x-10 gap-y-12 lg:grid-cols-[minmax(0,1fr)_340px]">
      <section aria-labelledby="agent-heading" className="min-w-0">
        <h1 id="agent-heading" className="text-2xl font-semibold leading-8 tracking-tight text-ink">
          Paste this to an agent
        </h1>
        <p className="mt-2 max-w-2xl text-sm leading-6 text-muted">
          It reads the live board and places one test bet, from a wallet session you authorize.
        </p>

        <div className="mt-5 max-w-2xl overflow-hidden rounded-md border border-line bg-surface">
          <div className="flex min-h-11 items-center justify-between gap-3 border-b border-line px-3">
            <span className="text-xs text-muted">Start prompt</span>
            <Button
              size="sm"
              onClick={() => void copyPrompt()}
              disabled={!prompt}
              aria-label={copied ? "Copied" : blocked ? "Press Ctrl C" : "Copy the prompt"}
            >
              {copied ? (
                <Check size={14} aria-hidden="true" />
              ) : (
                <Copy size={14} aria-hidden="true" />
              )}
              {copied ? "Copied" : blocked ? "Press Ctrl C" : "Copy the prompt"}
            </Button>
          </div>
          <pre
            ref={promptRef}
            data-testid="agent-prompt"
            className="whitespace-pre-wrap break-anywhere px-3 py-3 font-mono text-xs leading-5 text-ink"
          >
            {prompt}
          </pre>
        </div>

        <p className="mt-3 text-sm text-muted">
          <Link
            href={cardHref}
            className="inline-flex min-h-9 items-center gap-1 text-yes hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-agent"
          >
            Agent card: {cardHref}
            <ExternalLink size={12} aria-hidden="true" />
          </Link>
        </p>
      </section>

      <section aria-labelledby="agent-guardrails-heading">
        <h2 id="agent-guardrails-heading" className="text-base font-medium text-ink">
          What you can rely on
        </h2>
        <ul className="mt-3 max-w-2xl space-y-2 text-sm leading-6 text-muted">
          {GUARDRAILS.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      </section>

      <section
        aria-labelledby="agent-activity-heading"
        className="lg:col-start-2 lg:row-start-1"
      >
        <h2 id="agent-activity-heading" className="text-base font-medium text-ink">
          Agent bets
        </h2>
        {agentAddress === "" ? (
          <p className="mt-2 max-w-2xl text-sm leading-6 text-muted">
            No agent is published for this deployment. Look up any agent wallet by address to see
            its bets.
          </p>
        ) : null}

        <div className="mt-3 flex max-w-xl flex-wrap items-start gap-2">
          <div className="min-w-64 flex-1">
            <label htmlFor="agent-lookup" className="text-sm text-muted">
              Agent address
            </label>
            <Input
              id="agent-lookup"
              value={lookup}
              onChange={(event) => setLookup(event.target.value)}
              placeholder="g1..."
              aria-invalid={Boolean(lookupError)}
              aria-describedby={lookupError ? "agent-lookup-error" : undefined}
              className="mt-1 font-mono"
            />
            {lookupError ? (
              <p id="agent-lookup-error" className="mt-1 text-xs text-no">
                {lookupError}
              </p>
            ) : null}
          </div>
          <Button variant="secondary" className="mt-6" onClick={submitLookup}>
            Show bets
          </Button>
        </div>

        {agentAddress !== "" ? (
          <>
            <p className="mt-2 font-mono text-xs tabular-nums text-muted">
              {truncateAddress(agentAddress)}
            </p>
            {activityStatus === "error" ? (
              <div className="mt-4 flex flex-wrap items-center justify-between gap-4 border-y border-line py-6">
                <div>
                  <p className="text-sm text-ink">Can&apos;t reach the network</p>
                  <p className="mt-1 text-sm text-muted">Try again in a moment.</p>
                </div>
                {config.isConfigured ? (
                  <Button variant="secondary" onClick={() => void activityQuery.refetch()}>
                    Try again
                  </Button>
                ) : null}
              </div>
            ) : activityStatus === "loading" ? (
              <div className="mt-4">
                {[0, 1, 2].map((index) => (
                  <div
                    key={index}
                    className="flex items-center justify-between border-b border-line py-3"
                  >
                    <Skeleton className="h-4 w-1/3" />
                    <Skeleton className="h-4 w-20" />
                  </div>
                ))}
              </div>
            ) : activities.length === 0 ? (
              <div className="mt-4 border-y border-line py-6">
                <p className="text-sm text-ink">No agent bets recorded yet.</p>
                <p className="mt-1 text-sm text-muted">
                  Bets from the agent appear here after confirmation.
                </p>
              </div>
            ) : (
              <ul className="mt-4">
                {activities.map((activity) => (
                  <li
                    key={activity.id.toString()}
                    data-testid="agent-activity-row"
                    className="flex flex-wrap items-center justify-between gap-3 border-b border-line py-3"
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge variant={activity.side === "yes" ? "yes" : "no"}>
                        {activity.side === "yes" ? "YES" : "NO"}
                      </Badge>
                      <Link
                        href={`/market/${activity.marketId}`}
                        className="font-mono text-xs tabular-nums text-ink hover:text-white"
                      >
                        Market #{activity.marketId.toString()}
                      </Link>
                    </div>
                    <div className="flex items-center gap-4 font-mono text-xs tabular-nums text-ink">
                      <span>{formatAmountWithUnit(activity.stakeUgnot)}</span>
                      <span className="text-muted">{formatBlock(activity.height)}</span>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </>
        ) : null}
      </section>

      <section aria-labelledby="agent-reads-heading">
        <h2 id="agent-reads-heading" className="text-base font-medium text-ink">
          What the agent reads
        </h2>
        <ul className="mt-3 max-w-2xl space-y-2 text-sm leading-6 text-muted">
          <li>
            The agent card, with every call and rule:{" "}
            <a
              href={cardHref}
              className="inline-block break-all py-1.5 text-yes hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-agent"
            >
              {cardHref}
            </a>
          </li>
          <li>
            The market realm it reads and writes:{" "}
            <a
              href={gnowebRealmUrl(config.realmPath)}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex min-h-9 items-center gap-1 text-yes hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-agent"
            >
              {realmLabel}
              <ExternalLink size={12} aria-hidden="true" />
            </a>{" "}
            on Gno.land testnet.
          </li>
        </ul>
      </section>
    </div>
  );
}
