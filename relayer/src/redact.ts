export const REDACTED = "[REDACTED]";

// Replaces every occurrence of each secret in text. Split and join instead of
// replaceAll with a regex so secrets never need escaping.
export function redactSecrets(text: string, secrets: ReadonlyArray<string | undefined | null>): string {
  let out = text;
  for (const secret of secrets) {
    if (secret === undefined || secret === null || secret.length === 0) continue;
    out = out.split(secret).join(REDACTED);
  }
  return out;
}
