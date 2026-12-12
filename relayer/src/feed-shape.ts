// Shape guards for the feed realm's accepted keys. Every limit here is copied
// from the published, immutable on chain code:
//   r/feed/submit.gno    isValidSymbol, isValidMatchID, isValidOutcome,
//                        value > 0, decimals <= maxDecimals
//   r/feed/state.gno     maxSymbolLength 16, maxMatchIDLength 64,
//                        maxOutcomeLength 32, maxDecimals 18
//   r/vinalize/create.gno validatedPriceSymbol and validFeedPart agree with
//                        the feed on all three charsets, so no translation is
//                        needed between the two entry points.
// A submission that fails these checks panics on chain and wastes the
// transaction, so the relayer drops it before signing.

export const MAX_SYMBOL_LENGTH = 16;
export const MAX_MATCH_ID_LENGTH = 64;
export const MAX_OUTCOME_LENGTH = 32;
export const MAX_DECIMALS = 18;

const SYMBOL_PATTERN = /^[A-Z0-9]{1,16}$/;
// Length bounds are checked separately because the regex counts UTF-16 units
// while the realm counts bytes; the ASCII-only class keeps both in agreement.
const MATCH_ID_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const OUTCOME_PATTERN = /^[a-z]+(?:-[a-z]+)*$/;
const UNSIGNED_DECIMAL = /^[0-9]+$/;

export function isValidSymbol(symbol: string): boolean {
  return symbol.length >= 1 && symbol.length <= MAX_SYMBOL_LENGTH && SYMBOL_PATTERN.test(symbol);
}

export function isValidMatchId(matchId: string): boolean {
  if (matchId.length < 4 || matchId.length > MAX_MATCH_ID_LENGTH) return false;
  return MATCH_ID_PATTERN.test(matchId);
}

export function isValidOutcome(outcome: string): boolean {
  if (outcome.length < 1 || outcome.length > MAX_OUTCOME_LENGTH) return false;
  return OUTCOME_PATTERN.test(outcome);
}

export function acceptsPriceSubmission(symbol: string, value: string, decimals: number): boolean {
  if (!isValidSymbol(symbol)) return false;
  if (!UNSIGNED_DECIMAL.test(value)) return false;
  if (BigInt(value) <= 0n) return false;
  return Number.isInteger(decimals) && decimals >= 0 && decimals <= MAX_DECIMALS;
}

export function acceptsResultSubmission(matchId: string, outcome: string): boolean {
  return isValidMatchId(matchId) && isValidOutcome(outcome);
}
