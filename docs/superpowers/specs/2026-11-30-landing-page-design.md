# Landing page at `/`

## Intent

Today `/` sends visitors to sign-in. It becomes a public landing page for couples deciding
whether to try Couples Budget: what it does, how it works for two people, whether their money
data is safe, and what it costs. Supporting the project (GitHub Sponsors) is secondary.

## Goals

- A visitor understands the product and the two-partner flow in under a minute, and can start
  with one click (**Start planning, free** → `/signin`).
- The privacy and encryption story is clear and true to the code (`docs/encryption.md`).
- A calm "Support the project" section and a footer link to GitHub Sponsors.

## Non-goals and anti-goals

- No payments in the app; donations only link out to GitHub Sponsors.
- No new design language: it must look like the app in its screenshots.
- No claims the code doesn't back (no "bank-grade", no features that don't exist).
- Not a page for signed-in members: they still go straight to `/dashboard` (or `/onboarding`).

## Approaches

1. **Page in the app's own style (chosen).** Same components, colours and type as the app;
   strings in `messages/en.json`. Fastest, consistent, and shows what people will use.
2. A separate marketing design picked with the website-design skill: more polished, but more
   work and it would look unlike the screens it shows.
3. A separate static site: a second deploy and domain for one page. Rejected.

## Design

**Routing.** `src/app/page.tsx`: signed in → `/dashboard` or `/onboarding` as today; signed out
→ the landing page (no redirect). Sign-out keeps going to `/signin?signedOut=1`.

**Sections, top to bottom** (mobile-first, single column on phones):

1. Header: logo, **Sign in** link.
2. Hero: a one-line promise (plan the year's budget together, each privately first, then side
   by side), a short supporting line, **Start planning, free** (primary, `/signin`) and **See how
   it works** (anchor), then the walkthrough GIF.
3. How it works: four steps (import the year's expenses, each sets a commitment, take expenses
   on the board, review together and approve), each with its screenshot.
4. What makes it different: private until the joint review; encrypted so the server can't read
   the budget; free and open source (AGPL), no ads.
5. Questions: cost, what you need (a CSV from your finance tool; link the import template),
   what happens to your data, can I use it alone.
6. Support the project: two or three calm sentences and a **Sponsor on GitHub** link.
7. Footer: source code (GitHub), licence, sponsor, sign in.

**Content rules.** All text in `messages/en.json` under `landing.*`; no sentences built by
joining strings. Partner colours only next to names or labels. AA contrast, 44 px targets.
Page metadata (title, description, Open Graph image from a screenshot).

**Images.** `npm run docs:screenshots` also writes the images the page uses to
`public/landing/` (the Docker image leaves out `docs/`). Served with `next/image` and alt text.

**GitHub.** `.github/FUNDING.yml` with `github: [edruela]` so the repo shows a Sponsor button.
Sponsor link: `https://github.com/sponsors/edruela` (works once the profile is enrolled).

**Tests.** e2e: an anonymous visitor sees the landing page at `/` and **Start planning, free**
leads to sign-in; a signed-in member at `/` lands on the dashboard; the landing page passes the
axe accessibility check in `e2e/a11y.spec.ts`. The existing test that expects `/` to redirect
to sign-in changes accordingly.

**Docs.** README "What it does" mentions the landing page; the docs-keeper routine runs as usual.

## Left to the builder

Exact copy within these sections and rules, which screenshots go with which step, and the
spacing and layout details, following `design-reference/` and the existing screens.
