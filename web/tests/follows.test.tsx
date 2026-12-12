import { act, fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import { BettorTag } from "@/components/markets/bettor-tag";
import { FOLLOW_LIMIT, isFollowing, listFollows, toggleFollow } from "@/lib/follows";

const BETTOR = "g1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqf5";
const OTHER = "g1103lx8v5figrpaq24adfcrgvjpe3nq493sq8l5";

describe("follows", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it("starts with nobody followed", () => {
    expect(listFollows()).toEqual([]);
    expect(isFollowing(BETTOR)).toBe(false);
  });

  it("follows and unfollows an address", () => {
    expect(toggleFollow(BETTOR)).toBe(true);
    expect(listFollows()).toEqual([BETTOR]);
    expect(isFollowing(BETTOR)).toBe(true);
    expect(toggleFollow(BETTOR)).toBe(false);
    expect(listFollows()).toEqual([]);
  });

  it("rejects an address the chain cannot hold", () => {
    expect(toggleFollow("not-an-address")).toBe(false);
    expect(listFollows()).toEqual([]);
  });

  it("keeps the newest follow first", () => {
    toggleFollow(BETTOR);
    toggleFollow(OTHER);
    expect(listFollows()).toEqual([OTHER, BETTOR]);
  });

  it("caps the list at the follow limit", () => {
    const addresses = Array.from({ length: FOLLOW_LIMIT + 2 }, (_, index) =>
      `g1${String(index).padStart(2, "0")}${"a".repeat(36)}`.slice(0, 40),
    );
    for (const address of addresses) {
      toggleFollow(address);
    }
    expect(listFollows()).toHaveLength(FOLLOW_LIMIT);
  });

  it("survives a corrupt stored list", () => {
    localStorage.setItem("vinalize:follows", "{oops");
    expect(listFollows()).toEqual([]);
  });

  it("follows from the bettor popover", () => {
    render(<BettorTag address={BETTOR} netUgnot={1200000n} />);
    fireEvent.click(screen.getByRole("button", { name: /^Bettor details for / }));
    const follow = screen.getByRole("button", { name: "Follow" });
    fireEvent.click(follow);

    expect(listFollows()).toEqual([BETTOR]);
    expect(screen.getByRole("button", { name: "Following" })).toBeInTheDocument();

    act(() => {
      toggleFollow(BETTOR);
    });
    expect(isFollowing(BETTOR)).toBe(false);
  });
});
