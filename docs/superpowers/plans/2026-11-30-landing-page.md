# Landing Page Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A public landing page at `/` for couples deciding whether to try Couples Budget, with
a secondary GitHub Sponsors section; signed-in members keep going to their dashboard.

**Architecture:** `src/app/page.tsx` renders the landing page for signed-out visitors and keeps
today's redirects for signed-in ones. Sections are server components in `src/app/landing/`
using the app's `ui.tsx` components and theme. Images are statically imported from
`src/assets/landing/` (bundled into `.next/static`, since the runtime image copies neither
`public/` nor `docs/`), refreshed by `npm run docs:screenshots`.

**Tech Stack:** Next.js 16 App Router, next-intl, Tailwind, next/image, Playwright + axe.

**Spec:** `docs/superpowers/specs/2026-11-30-landing-page-design.md`

## Global Constraints

- All text in `messages/en.json` under `landing.*`; no sentences built by joining strings.
- The app's own look: `buttonClass`, `Card`, `Logo`, theme colours; partner colours only next to a name or label.
- WCAG AA contrast; buttons, form controls and `nav` links at least 44 px (`e2e/a11y.spec.ts` checks this).
- No claims the code doesn't back; no payments in the app.
- Sponsor URL `https://github.com/sponsors/edruela`; source URL `https://github.com/edruela/invweb.couplesBudget`.
- Signed in: `/` → `/dashboard` (in a family) or `/onboarding`, as today.

## Review Focus

- **An auto-playing, looping GIF** fails WCAG 2.2.2: the walkthrough starts paused (still image) and has a Play/Pause button → Task 2 e2e.
- **A visitor with an expired session cookie** must see the landing page, not an error or a redirect loop → Task 2 e2e (bogus session cookie).
- **A 320 px wide phone** must not scroll sideways → Task 2 e2e (`scrollWidth <= innerWidth`).
- **Footer and header links** are `nav a` and must be 44 px → covered by the a11y check added in Task 2.
- **Someone who signs out** still goes to `/signin?signedOut=1`, not the landing page → existing `e2e/auth.spec.ts` sign-out test stays green.

---

### Task 1: Landing images

**Files:**
- Create: `scripts/sync-landing-images.mjs`, `src/assets/landing/*` (copies)
- Modify: `package.json` (`docs:screenshots`)

**Interfaces:**
- Produces: `src/assets/landing/{walkthrough.gif,02-import-preview.png,04-commitment.png,05-board.png,07-review.png}`

- [ ] **Step 1:** `scripts/sync-landing-images.mjs` copies exactly those five files from `docs/images/` to `src/assets/landing/` (creating the folder), failing with a clear message if one is missing.
- [ ] **Step 2:** Append `&& node scripts/sync-landing-images.mjs` to `docs:screenshots`.
- [ ] **Step 3:** Run `node scripts/sync-landing-images.mjs`; expected: five files in `src/assets/landing/`.
- [ ] **Step 4:** Commit.

### Task 2: The landing page

**Files:**
- Create: `src/config/project.ts`, `src/app/landing/LandingPage.tsx`, `src/app/landing/WalkthroughPlayer.tsx`
- Modify: `src/app/page.tsx`, `messages/en.json`, `e2e/auth.spec.ts`, `e2e/a11y.spec.ts`
- Test: `e2e/landing.spec.ts`

**Interfaces:**
- Consumes: Task 1 images.
- Produces: `SPONSOR_URL`, `SOURCE_URL`, `LICENSE_URL` in `src/config/project.ts`; `LandingPage` (server component, no props); `WalkthroughPlayer` (client, props `{ poster: StaticImageData; gif: StaticImageData; playLabel: string; pauseLabel: string; alt: string }`).

- [ ] **Step 1: Failing tests** in `e2e/landing.spec.ts`:
  - `an anonymous visitor sees the landing page`: `goto("/")` stays on `/`; heading level 1 visible; link "Start planning, free" has `href` `/signin`; link "Sponsor on GitHub" has `href` `SPONSOR_URL`.
  - `the walkthrough starts paused and can be played and paused`: button "Play the walkthrough" visible and no `img[src*="walkthrough"]`; click → that img visible and button "Pause the walkthrough"; click → back.
  - `an expired session still sees the landing page`: add cookie `authjs.session-token=bogus` for localhost, `goto("/")` → URL `/`, heading level 1 visible.
  - `a signed-in member goes to the dashboard`: `createFamilyAs(...)`, `goto("/")` → URL `/dashboard`.
  - `no sideways scrolling on a 320 px phone`: viewport 320×640, `goto("/")`, `document.documentElement.scrollWidth <= window.innerWidth`.
  - Change `e2e/auth.spec.ts` "an anonymous visitor is sent to the sign-in page" to drop `"/"` from its list; add `expectAccessible(page, "landing")` after `goto("/")` at the start of the a11y test.
- [ ] **Step 2:** Run `npx playwright test e2e/landing.spec.ts` → FAIL (redirect to `/signin`).
- [ ] **Step 3:** `src/app/page.tsx`: `getSessionUser()`; null → `<LandingPage />`; otherwise today's redirect. Export `generateMetadata` with `landing.meta.title`/`description` and an Open Graph image (`05-board.png`).
- [ ] **Step 4:** `LandingPage` sections in spec order (header, hero, how it works ×4 with screenshots, why it's different ×3, questions ×4 as `<details>`, support, footer `<nav>`). Hero: `buttonClass.primary` to `/signin`, `buttonClass.secondary` to `#how-it-works`, `WalkthroughPlayer` (poster `05-board.png`). Images via `next/image` with `unoptimized`, `sizes`, alt text from messages. External links `rel="noopener"`. Footer links `min-h-11`.
- [ ] **Step 5:** `messages/en.json` `landing.*` copy (true to the code: private until review per CLAUDE.md privacy rules, encrypted per `docs/encryption.md`, free/AGPL, CSV import with link to `/import-template` if it serves the template, else to the fixture on GitHub).
- [ ] **Step 6:** `npm run lint && npm run typecheck`, then `npx playwright test e2e/landing.spec.ts e2e/auth.spec.ts e2e/a11y.spec.ts` → PASS.
- [ ] **Step 7:** Look at the page at 1280 px and 390 px (screenshot) and fix anything that doesn't look like the app.
- [ ] **Step 8:** Commit.

### Task 3: Sponsor button and docs

**Files:**
- Create: `.github/FUNDING.yml` (`github: [edruela]`)
- Modify: README via docs-keeper

- [ ] **Step 1:** Add `.github/FUNDING.yml`.
- [ ] **Step 2:** Run the `docs-keeper` agent (README "What it does", project layout for `src/assets/`, `docs:screenshots` now also refreshes the landing images).
- [ ] **Step 3:** `npm run format:check`; commit.
