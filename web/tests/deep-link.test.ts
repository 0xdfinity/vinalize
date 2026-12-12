import { describe, expect, it } from "vitest";
import { copySideFromSearch } from "@/lib/deep-link";

describe("copy side from the query string", () => {
  it.each([
    ["?side=yes", "yes"],
    ["?side=no", "no"],
    ["?side=YES", "yes"],
    ["?side= No ", "no"],
    ["?q=1&side=no", "no"],
    ["", null],
    ["?side=", null],
    ["?side=maybe", null],
    ["?side=yes&side=no", "yes"],
    ["?sort=close", null],
  ])("reads %s as %s", (search, expected) => {
    expect(copySideFromSearch(search)).toBe(expected);
  });
});
