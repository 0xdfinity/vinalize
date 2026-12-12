# Vinalize social copy

## Bio (131 chars, two sentences)

Prediction markets that settle themselves. Create a market on any public Gno realm and the chain decides - no oracle, no committee.

## Post 1 - the Gno thesis (219 chars)

Go is eating smart contracts. Gno.land can do hundreds of thousands of things nothing else can - so why bet on the same old questions? Vinalize turns any of it into a market that settles itself. No oracle. No committee.

## Post 2 - what makes it different + early access (186 chars)

Your market. Your rule. Any realm. Point Vinalize at any public Gno realm and the chain decides the outcome. Ten ways to settle today. What would you make a market on? Early access soon.

## Post 3 - early access + link (167 chars)

Early access is open. Make a market on any realm, pick a side, and let the chain call it. No oracle. No committee. Just the rule and the result. -> vinalize.vercel.app

## The any-realm claim, precisely

Anyone can create a market: CreateMarket has no caller guard. Any public realm can settle it: the external_report resolver target is validated only as a public gno.land/r/... path, and the resolver realm is pinned at creation - only it can report. The creator still publishes a small resolver that reads that realm's getter and calls Report; the create dialog generates the code and the publish command.

## Upload assets

- vinalize-avatar-400.png - profile picture (X crops it to a circle; the mark is centered and safe)
- vinalize-avatar-1024.png - high-res profile picture for LinkedIn/Discord
- vinalize-banner-1500x500.png - X/Twitter header
- vinalize-og-1200x630.png - link preview card (Open Graph)
