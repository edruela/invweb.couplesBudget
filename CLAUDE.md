# Couples Budget Planner

A multi-tenant web app where a couple plans their household budget for the year. Each partner plans privately, then both reconcile together and approve a final budget.

Read these before writing code:
- `docs/requirements.md` – product requirements (source of truth for behaviour)
- `docs/build-plan.md` – milestones, data model and acceptance criteria
- `design-reference/` – clickable mock screens (HTML). Use them for layout, copy and colours, not as code to copy.
- `fixtures/budget-import-template.csv` – sample import file (25 rows)

## Stack (default – ask before changing)

- Next.js (App Router) + TypeScript (strict) + React Server Components where they fit
- PostgreSQL + Prisma; local database through `docker compose`
- Auth.js with email magic-link sign-in
- Tailwind CSS
- dnd-kit for the planning board (keyboard and touch support included)
- next-intl for translations
- Zod for validating every input (forms, API, CSV rows)
- Vitest for unit tests, Playwright for end-to-end tests

## Commands

Keep these working and listed here as you add them:
- `npm run dev` – start the app
- `npm run db:up` – start Postgres in Docker
- `npm run db:migrate` – run Prisma migrations
- `npm run db:seed` – seed the demo family (Daniel and Maria Rivera, 2027, from the fixture CSV)
- `npm run lint`, `npm run typecheck`, `npm test` (unit `*.test.ts` and database `*.int.test.ts`; needs `npm run db:up`), `npm run test:e2e`
- `npm run db:down` – stop Postgres; `npm run db:deploy` – apply migrations without prompting (CI)
- `npm run format` / `npm run format:check` – Prettier
- `npm run docs:screenshots` – regenerate the README screenshots and walkthrough GIF, then copy the landing page's images to `src/assets/landing/` (production build + Playwright; needs `npm run db:up`)
- `npm run security` – security scans in Docker (needs Docker): Semgrep on our code, Trivy on npm dependencies and Terraform, Gitleaks over the git history. Reports go to `.security-reports/`; `scripts/security-scan.sh image <ref>` scans a Docker image. CI, deploy and DAST checks and how to add an exception: `infra/README.md` "Security checks"
- `scripts/set-database-url.sh [dev|prod]` – store a Neon connection string as a deploy environment's `DATABASE_URL` secret
- Deployment (Cloud Run + Neon, Terraform in `infra/`): pushes to `main` deploy to dev, published releases to prod. See `infra/README.md`.

Node 24 (see `.nvmrc`; run `nvm use`). Copy `.env.example` to `.env` first. In development the magic sign-in link is printed in the `npm run dev` terminal.

## Domain rules (do not break these)

**Families and tenancy**
- A family is the tenant. Every table that holds family data has `familyId`, and every query is scoped through the signed-in user's membership. Never trust a `familyId` sent by the client.
- A family has at most two partners: the owner, who created it, and one invited partner.
- Currency and language are family settings. Both partners always see the same currency and language.
- Currency is display only: one currency per family, and changing it never converts amounts. It can be changed at any time.

**Money**
- Store money as integers in fixed hundredths (cents), whatever the currency, so switching currency only changes how amounts are shown. Never use floats for money.
- Regular amounts are per month. Special project amounts are per year. Label the unit on every amount shown.
- Format amounts with `Intl.NumberFormat` using the family's currency and language.

**Budget year flow**
- Statuses: `setup` → `planning` → `review` → `approved`. Going back from `approved` to `review` ("reopen") clears both approvals.
- Setup: one partner imports the expense file (see Import). Planning can start once at least one expense exists.
- Step 1: each partner sets a monthly regular commitment and an annual special commitment (draft or submitted).
- Locks only come from a partner's own action: submitting the commitment locks it, and submitting the board locks the board. Importing expenses or changing status never locks anything.
- Step 2: each partner takes expenses on the board. The family moves to `review` when both partners have submitted their board.

**Privacy before the joint review**
- Before `review`, the API must never return the other partner's commitment amounts, budget meters or totals.
- The other partner's taken expenses are visible only as "taken by partner": the expense itself plus a flag. Enforce this on the server, not only in the UI. Write tests for it.

**Taking expenses (locking)**
- One allocation per expense, enforced by a unique constraint. The first partner to take an expense gets it. A second attempt returns 409 and the client shows the card as taken.
- The board updates in near real time: use server-sent events or polling every few seconds, whichever is simpler to keep reliable.
- A card can only go into the lane that matches its bucket: regular cards into Regular expenses, special cards into Special projects.
- During planning a partner can release only their own expenses. Expenses the other partner has taken can only be changed during the joint review.
- Going over budget is allowed but flagged: amber from 85% of the commitment, red above 100%.

**Joint review**
- Either partner can assign an expense to Partner A, Partner B or a split (percentage, 50/50 by default), leave it uncovered, edit its amount, remove it, or add a new one.
- Roll-over (on by default, can be switched off): for each partner, `max(0, regular commitment − regular covered) × 12` is added to that partner's special projects for the year.
- A split counts each partner's share toward their own totals.
- Log every change made during review (who, what, before, after) for the "Decided at the joint review" list on the final budget.
- The budget is approved when both partners approve. Any change after one approval clears both approvals.

**Import (v0)**
- Reconciliation happens in the family's external finance system. The app imports its output: one CSV row per category and subcategory.
- Files must be CSV with UTF-8 encoding; anything else is rejected as an unsupported file format.
- Columns: `category`, `subcategory`, `bucket` (`regular` or `special`), `amount`, and optional `previous_amount`. Column names are case-insensitive. Ignore a byte-order mark at the start of the file. Strip currency symbols and thousands separators from amounts.
- A row is rejected if it has a missing value, an unknown bucket, an amount that isn't above 0, a `previous_amount` that isn't a number, or a category and subcategory already used earlier in the file (case-insensitive). Valid rows can be imported even when some rows fail.
- Always show a preview before saving.
- An expense is one budget line: a category › subcategory (an item, a group or a subgroup) with one amount (the average per month for regular, the total per year for special). Manually added expenses have the same shape (category, subcategory, bucket, amount) and the same rule: category + subcategory is unique within a budget year, case-insensitive.
- Uploading a corrected file: update matching category and subcategory expenses and keep their allocation, add new rows, and mark expenses missing from the new file as `missing_from_import` so they are flagged in the review. Manually added expenses are never touched by an import.
- Either partner can import while the year is in `setup` or `planning`; importing closes when the joint review starts. The first import moves the year from `setup` to `planning`. A file row that matches a manually added expense is skipped and listed ("already added by hand"). Confirming re-validates the file on the server; the preview is never trusted.

## Internationalization

- No hard-coded UI strings. All text lives in `messages/en.json`.
- English only for now. Spanish, French and Italian come next, so structure keys by screen and avoid building sentences by joining strings.

## UI conventions

- Partner A is blue (#1D4ED8), Partner B is green (#15803D), uncovered is amber (#B45309), over budget is red (#B91C1C). Never use colour alone: always show a name or label too.
- Mobile-first. The board stacks its three lanes on narrow screens. Drag and drop must also work by keyboard and touch, and every card has an Add or Return button as an alternative to dragging.
- Calm, friendly tone in copy. Keep text at WCAG AA contrast and touch targets at least 44 px.
- No `style` props in server-rendered markup: the production CSP blocks inline style attributes. Use Tailwind classes or SVG attributes instead, and `StaticImage` (`src/components/StaticImage.tsx`) instead of `next/image`.

## Working style

- Build one milestone from `docs/build-plan.md` at a time. At the end of each one, run lint, typecheck and tests, then stop and summarize what changed and anything left open.
- Put domain logic (totals, roll-over, CSV validation, permissions) in pure functions under `src/domain/` with unit tests. Keep it out of components.
- If the requirements are unclear or contradict each other, ask before guessing.
- Keep the docs true to the code. After any implementation, run the `docs-keeper` agent (it follows `.claude/skills/update-docs/SKILL.md`); the Stop hook `.claude/hooks/docs-sync.sh` asks for it when code changed since the last docs review.
