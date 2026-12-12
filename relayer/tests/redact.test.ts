import { describe, expect, it } from "vitest";
import { redactSecrets } from "../src/redact.ts";

describe("redactSecrets", () => {
  it("replaces every occurrence of a secret", () => {
    expect(redactSecrets("pass=hunter2 and pass=hunter2 again", ["hunter2"])).toBe(
      "pass=[REDACTED] and pass=[REDACTED] again",
    );
  });

  it("replaces each of several secrets", () => {
    expect(redactSecrets("a alpha b beta", ["alpha", "beta"])).toBe("a [REDACTED] b [REDACTED]");
  });

  it("ignores empty, undefined and null secrets", () => {
    expect(redactSecrets("unchanged", ["", undefined, null])).toBe("unchanged");
  });

  it("leaves text alone when no secret matches", () => {
    expect(redactSecrets("nothing to see", ["hunter2"])).toBe("nothing to see");
  });
});
