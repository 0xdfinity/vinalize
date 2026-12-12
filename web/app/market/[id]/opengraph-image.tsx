import { ImageResponse } from "next/og";
import { config } from "@/lib/config";
import { formatAmountWithUnit, formatPercent } from "@/lib/format";
import { readView, viewExpressions } from "@/lib/gno";
import { mapOptionalMarket, marketQuestion, type Market } from "@/lib/market";
import { calculateOdds } from "@/lib/math";
import type { ResolverKind } from "@/lib/resolvers";

export const alt = "A Vinalize prediction market";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

/** The card is an ad for the market, so it may lag a few minutes behind. */
export const revalidate = 300;

// The same tokens the app uses, written out because the image is not Tailwind.
const PAGE = "#0B0E14";
const SURFACE = "#141923";
const LINE = "#1F2937";
const INK = "#E6EDF3";
const MUTED = "#8491A0";
const YES = "#10B981";
const NO = "#F43F5E";
const SITE = "vinalize.vercel.app";

const RESOLVER_WORDS: Record<ResolverKind, string> = {
  balance: "a wallet balance",
  wrapped_balance: "a wrapped balance",
  supply: "GNOT supply",
  wrapped_supply: "wrapped GNOT supply",
  gov_passes: "a GovDAO vote",
  gov_denied: "a GovDAO vote",
  valset_count: "the validator set",
  price_above: "the price feed",
  match_win: "the match result",
  external_report: "a realm getter",
};

async function loadMarket(id: string): Promise<Market | null> {
  if (!config.isConfigured || !/^[0-9]+$/.test(id)) {
    return null;
  }
  try {
    return mapOptionalMarket(await readView(viewExpressions.market(id)));
  } catch {
    // A failed read is a generic card, never an invented split.
    return null;
  }
}

function shorten(text: string, max: number): string {
  const clean = text.trim().replace(/\s+/g, " ");
  return clean.length > max ? `${clean.slice(0, max - 1).trimEnd()}…` : clean;
}

function questionSize(question: string): number {
  if (question.length > 100) return 36;
  if (question.length > 70) return 42;
  return 48;
}

function StatusBadge({ market }: { market: Market }) {
  const resolved = market.status === "resolved";
  const label = !resolved
    ? "Open"
    : market.outcome === "yes"
      ? "Resolved YES"
      : market.outcome === "no"
        ? "Resolved NO"
        : "Invalid";
  const color = !resolved ? MUTED : market.outcome === "yes" ? YES : market.outcome === "no" ? NO : MUTED;
  const border = !resolved ? LINE : market.outcome === "yes" ? "rgba(16,185,129,0.4)" : market.outcome === "no" ? "rgba(244,63,94,0.4)" : LINE;
  const background = !resolved
    ? SURFACE
    : market.outcome === "yes"
      ? "rgba(16,185,129,0.12)"
      : market.outcome === "no"
        ? "rgba(244,63,94,0.12)"
        : SURFACE;
  return (
    <span
      style={{
        display: "flex",
        alignItems: "center",
        borderRadius: 6,
        border: `1px solid ${border}`,
        background,
        color,
        padding: "6px 14px",
        fontSize: 20,
        fontWeight: 500,
      }}
    >
      {label}
    </span>
  );
}

function SidePanel({
  label,
  share,
  pool,
  color,
}: {
  label: string;
  share: string;
  pool: string;
  color: string;
}) {
  return (
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        flex: 1,
        gap: 10,
        border: `1px solid ${LINE}`,
        borderRadius: 8,
        background: SURFACE,
        padding: "18px 24px",
      }}
    >
      <div
        style={{
          display: "flex",
          alignItems: "baseline",
          justifyContent: "space-between",
        }}
      >
        <span style={{ fontSize: 22, fontWeight: 600, color }}>{label}</span>
        <span style={{ fontSize: 42, fontWeight: 600, color }}>{share}</span>
      </div>
      <span style={{ fontSize: 18, color: MUTED }}>{pool} in the pool</span>
    </div>
  );
}

export default async function Image({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const market = await loadMarket(id);
  const question = market
    ? shorten(marketQuestion(market), 130)
    : "Prediction markets on Gno.land";
  const total = market ? market.yesPoolUgnot + market.noPoolUgnot : 0n;
  const [yesBps, noBps] = market
    ? calculateOdds(market.yesPoolUgnot, market.noPoolUgnot)
    : [0, 0];

  return new ImageResponse(
    (
      <div
        style={{
          display: "flex",
          flexDirection: "column",
          width: "100%",
          height: "100%",
          background: PAGE,
          color: INK,
          padding: "52px 60px",
          justifyContent: "space-between",
        }}
      >
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: 14 }}>
            <div
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                width: 40,
                height: 40,
                borderRadius: 10,
                background: INK,
                color: PAGE,
                fontSize: 24,
                fontWeight: 700,
              }}
            >
              V
            </div>
            <span style={{ fontSize: 28, fontWeight: 600, letterSpacing: -0.5 }}>
              Vinalize
            </span>
          </div>
          {market ? <StatusBadge market={market} /> : null}
        </div>

        <div style={{ display: "flex", flexDirection: "column" }}>
          <div
            style={{
              display: "flex",
              fontSize: questionSize(question),
              lineHeight: 1.16,
              fontWeight: 600,
              letterSpacing: -0.8,
              color: INK,
              maxHeight: 220,
              overflow: "hidden",
            }}
          >
            {question}
          </div>

          {market && total > 0n ? (
            <div style={{ display: "flex", gap: 16, marginTop: 30 }}>
              <SidePanel
                label="YES"
                share={formatPercent(yesBps)}
                pool={formatAmountWithUnit(market.yesPoolUgnot)}
                color={YES}
              />
              <SidePanel
                label="NO"
                share={formatPercent(noBps)}
                pool={formatAmountWithUnit(market.noPoolUgnot)}
                color={NO}
              />
            </div>
          ) : (
            <div style={{ display: "flex", flexDirection: "column", marginTop: 24, gap: 8 }}>
              <span style={{ fontSize: 24, color: MUTED }}>
                {market
                  ? "No bets yet. The first bet sets the odds."
                  : "Every result settles from on-chain state. No admin decides it."}
              </span>
              <span style={{ fontSize: 24, color: MUTED }}>
                Take a side, and the chain settles who was right.
              </span>
            </div>
          )}
        </div>

        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            borderTop: `1px solid ${LINE}`,
            paddingTop: 20,
          }}
        >
          <span style={{ fontSize: 20, color: MUTED }}>
            {market
              ? `Settles from ${RESOLVER_WORDS[market.resolver.kind]}. Market #${market.id.toString()}.`
              : "Settles from on-chain state."}
          </span>
          <span style={{ fontSize: 20, color: MUTED }}>{SITE}</span>
        </div>
      </div>
    ),
    { ...size },
  );
}
