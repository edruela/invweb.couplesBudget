# Build plan

Build in this order. Each milestone ends with lint, typecheck and tests passing, and a short summary.

## Data model (starting point)

| Entity | Key fields | Notes |
| --- | --- | --- |
| Family | id, name, currency (ISO 4217), language (BCP 47, `en` for now) | The tenant |
| User | id, email, name | From Auth.js |
| Membership | familyId, userId, role (`owner` or `partner`), slot (`A` or `B`) | At most 2 per family. Slot sets the partner colour |
| Invite | familyId, email, token, expiresAt, acceptedAt | One open invite per family |
| BudgetYear | id, familyId, year, status (`setup`, `planning`, `review`, `approved`), rolloverEnabled (default true) | Unique on familyId + year |
| Commitment | budgetYearId, userId, regularMonthly, specialAnnual, status (`draft` or `submitted`) | One per partner per year. Amounts in minor units |
| BoardSubmission | budgetYearId, userId, submittedAt | Both present → status becomes `review` |
| ImportBatch | id, budgetYearId, fileName, uploadedBy, importedRows, skippedRows, createdAt | Keeps an import history |
| Expense | id, budgetYearId, category, subcategory, bucket (`regular` or `special`), amount, previousAmount, source (`import` or `manual`), createdBy, importBatchId, state (`active`, `removed`, `missing_from_import`), removedReason | Unique on budgetYearId + lower(category) + lower(subcategory). Amount per month for regular, per year for special |
| Allocation | expenseId (unique), budgetYearId, mode (`single` or `split`), ownerUserId, splitPercentA, takenAt | No row means not covered. Unique expenseId gives first-come locking |
| Approval | budgetYearId, userId, approvedAt | Cleared on any change |
| ReviewEvent | budgetYearId, userId, expenseId, action, before, after, createdAt | Feeds "Decided at the joint review" |

Every table with family data carries `familyId` (directly or through BudgetYear). Add a data-access helper that takes the session and only returns rows for the user's family.

## M0 – Project scaffold

- Next.js, TypeScript strict, Tailwind, Prisma, Docker Compose Postgres, Auth.js magic link (print the link to the console in development), next-intl with `messages/en.json`, Vitest, Playwright, ESLint, Prettier.
- CI workflow running lint, typecheck, unit tests and e2e tests.
- Seed script that creates the demo family from `fixtures/budget-import-template.csv`.

Done when: `npm run dev` shows a translated placeholder page after signing in, and CI passes.

## M1 – Families and settings

- Sign up, create a family (the creator becomes owner, slot A), invite the partner by email, accept the invite (slot B).
- Family settings: name, currency, language (English enabled; Spanish, French, Italian shown as coming soon).
- App shell: header with family name and year, nav to Dashboard and Family settings.
- Dashboard: the 4-step progress for the current year and each partner's status, never the other partner's amounts.

Done when: two users can form a family. A third user can't join it, and can't read any of its data through any route (with tests).

## M2 – Import expenses

- Upload screen with the file format help, the preview grouped by category, totals per bucket, and a list of skipped rows with line numbers and reasons.
- CSV parsing and validation as pure functions with unit tests covering every rejection rule, quoted fields, Windows line endings and a byte-order mark.
- Confirm saves an ImportBatch and its Expenses. A corrected file follows the merge rules in CLAUDE.md.

Done when: the fixture imports 25 expenses ($6,911/mo regular, $19,900/yr special), and a file with a bad row imports the rest and lists the bad row.

## M3 – Step 1: Commit contributions

- Monthly regular amount (show × 12 per year), annual special amount, total for the year, save draft, submit, edit until planning starts.

Done when: the other partner's API responses never include these amounts before review (with a test).

## M4 – Step 2: Planning board

- Three lanes: Backlog, Regular expenses, Special projects. Drag and drop with dnd-kit plus Add and Return buttons.
- Cards show category › subcategory, amount with its unit, the trend vs. `previousAmount`, a New tag for manual expenses, and "Taken by [partner]" greyed out and not draggable.
- Budget meters on both bucket lanes with the amber and red thresholds.
- "+ Add expense" in every lane (description and value required; in the Backlog lane the partner picks the bucket).
- Near real-time updates of taken cards. A conflicting take returns 409 and the card flips to taken.
- Submit board.

Done when: an e2e test with two browser sessions shows A taking a card, B seeing it greyed out within a few seconds, and B's attempt to take it failing cleanly.

## M5 – Step 3: Joint review

- Summary for each bucket: Partner A, Partner B and family, showing available, covered and balance. Special available includes the roll-over.
- Roll-over switch with the per-partner line "$X/mo unused × 12 = $Y".
- Expense groups: Not covered yet, Partner A covers, Partner B covers, Split, Removed, and Missing from import.
- Row actions: assign, split by percentage, edit amount, remove with an optional reason, restore. Add an expense together.
- Approvals from both partners. Any change clears approvals. Every change writes a ReviewEvent.

Done when: unit tests cover totals, splits and roll-over with the demo numbers, and the e2e flow reaches approved.

## M6 – Step 4: Final budget and export

- Read-only approved budget: totals, roll-over, each partner's monthly regular list and special projects list, and the changes decided at the review.
- Export to CSV and PDF. Reopen moves the year back to review and clears approvals.

Done when: the export totals match the screen, and reopening works.

## M7 – Hardening

- Tenant isolation tests on every route and server action.
- Check for hard-coded strings (lint rule or script). Accessibility pass on the board and review (keyboard-only run, axe checks in Playwright).
- Full e2e: sign up → invite → import → commit → board → review → approve → export.

## Demo numbers for tests

Commitments: Daniel (A) $4,500/mo regular and $8,000/yr special. Maria (B) $3,200/mo and $9,000/yr.
After the review in the mock: regular covered $6,761/mo of $7,700, roll-over $11,268/yr, special covered $27,400/yr of $28,268, so $868/yr is left unallocated.
