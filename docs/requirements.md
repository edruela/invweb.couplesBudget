# Couples Budget Planner – Requirements

## Overview

A simple web and mobile app that lets a couple (two partners) plan their household budget for the year. Each partner works independently first, then both reconcile together as a family. Money is split into two buckets:

- **Regular bucket** – a monthly commitment, used for recurring expenses.
- **Special projects bucket** – an annual commitment, used for one-off or larger projects.

## Users

- **Partner A** and **Partner B**: each has their own login and private working space.
- **Family view**: the shared space both partners see during the joint review.

## Core flow

The app follows four steps, shown as a progress stepper at the top:

1. Commit contributions (individual)
2. Plan expenses on the board (individual)
3. Joint review (shared)
4. Final budget (shared)

## Importing expenses (v0)

Before Step 2, one partner uploads a CSV exported from the family's finance system, and its rows become the backlog cards.

- **Reconciliation is external.** The finance system has already reconciled the transactions. The file only lists the expenses to allocate in the budget.
- **Level of detail:** one row per category and subcategory (for example Housing › Mortgage). No individual transactions.
- **Who and when:** either partner imports, once per budget year, before Step 2 starts. The imported list is shared by the family.

**File format (CSV with a header row)**

| Column | Required | Values | Example |
| --- | --- | --- | --- |
| category | Yes | Text | Housing |
| subcategory | Yes | Text, unique within its category | Mortgage |
| bucket | Yes | regular or special | regular |
| amount | Yes | Number above 0: average per month for regular, total per year for special | 2150 |
| previous_amount | No | Same unit as amount, for the year before; shows the trend on the card | 2150 |

Amounts are in the family's currency.

**Import flow**

1. Upload the CSV, or download the template first.
2. Preview the rows grouped by category, with a total for each bucket.
3. Check: rows with a missing value, an unknown bucket, an amount that isn't above 0, or a repeated category and subcategory are flagged and skipped. The other rows can still be imported.
4. Confirm: the valid rows become backlog cards.

**Uploading a corrected file:** matching category and subcategory cards are updated and keep whoever took them, new rows are added, and cards missing from the new file are flagged for the joint review.

## Step 1 – Commit contributions (individual)

Each partner defines how much they put into the budget for the selected year.

- Year selector (for example 2027).
- **Regular bucket**: monthly amount input, with the yearly total (monthly × 12) beside it.
- **Special projects bucket**: a single annual amount input.
- Summary card: the partner's total commitment for the year.
- Partners cannot see each other's commitment amounts until the joint review.
- Status: Draft or Submitted.

## Step 2 – Plan expenses on the board (individual)

Each partner plans on a Trello-style board with three swimlanes and drags expense cards between them.

**Swimlanes**

- **Backlog** – every expense from the imported file, one card per category and subcategory, showing both names, the amount, and the trend vs. the year before when the file gives it.
- **Regular expenses** – cards the partner will cover from their monthly commitment.
- **Special projects** – cards the partner will cover from their annual commitment.

**Drag and drop**

- Drag cards from the Backlog into the matching bucket lane, or back to the Backlog to release them.
- Each bucket lane header shows a live budget meter: commitment vs. allocated and the remaining balance. It turns amber near the limit and red when over. Going over is allowed but flagged.

**Privacy and locking**

- A partner never sees the other partner's commitment amounts or budget meters before the joint review.
- A partner does see which expenses the other has already taken. Those cards stay in the Backlog but are greyed out, labelled "Taken by partner", and cannot be dragged. This prevents covering the same expense twice.
- Locking is first come, first served and updates in real time. A taken expense stays with that partner. It can only be moved or removed during the joint review.

**Adding a new expense**

- Every lane has an "+ Add expense" button at the bottom, so a partner can add an expense that is not in the Backlog directly where it belongs.
- Required fields: description and value. The value is monthly in the Regular lane and annual in the Special projects lane. In the Backlog, the partner picks the bucket.
- New cards are tagged "New" and, once placed in a bucket lane, are greyed out for the other partner like any taken card.

**Filters**: by category, amount, and taken or available.

## Step 3 – Joint review (shared)

Both partners review the combined picture together.

**Summary per bucket**

- Total committed by Partner A, Partner B, and combined.
- Total expenses covered by each partner.
- Gap or surplus (combined commitment minus covered expenses).

**Expense groups**

- **Covered by Partner A**
- **Covered by Partner B**
- **Not covered yet** – imported or manual expenses nobody took (highlighted).
- **Conflicts** – should not occur, because a taken card is locked for the other partner; kept as a safety check.

**Actions on each expense**

- Assign to Partner A, Partner B, or split (by percentage, 50/50 by default).
- Remove from this year's budget (with an optional reason).
- Edit the planned amount.
- Add new manual expenses together.

**Live totals** update after each change, so the couple sees the gap close in real time.

- Option to adjust each partner's commitment from this screen if they agree to put more in.

**Roll-over to special projects**

- Unused regular budget can roll into the special projects bucket.
- Because regular is monthly and special projects is annual, the roll-over amount = unused monthly regular amount × 12.
- Example: $200/month of unused regular budget adds $2,400 to the year's special projects.
- The review screen shows the roll-over as its own line in the special projects total, and the couple confirms it together.

## Step 4 – Final budget (shared)

- The locked, approved budget for the year, per bucket and per partner.
- Monthly view: what each partner pays each month for regular expenses.
- Special projects list with annual amounts and owner.
- List of removed expenses for reference.
- Both partners approve to finalise. It can be reopened later.
- Export to PDF and CSV.

## Families and settings

The app is multi-tenant: many families use it, each fully isolated.

- **Family (tenant)**: a family account holds its two partners, its expenses, budgets and settings. No data is visible across families.
- **Sign-up**: one partner creates the family and invites the other by email.
- **Currency**: set per family in Family settings (for example USD, EUR, BRL). Every amount, meter and export uses the family's currency, so both partners always see the same one.
- **Language**: set per family in Family settings, alongside currency. The app launches in English only but is built for internationalization from day one: all UI text lives in translation files (no hard-coded strings), and number and date formats follow the family's language. Next languages planned: Spanish, French and Italian, with more later.

## Key screens

1. Login, family sign-up, partner invite and Family settings
2. Dashboard with the stepper and each partner's status, plus the Import expenses screen (upload, preview, confirm)
3. Commit contributions form
4. Swimlane board (Backlog, Regular expenses, Special projects) with budget meters and "Add expense"
5. Joint review
6. Final budget summary

## Design notes

- Clean, friendly, low-stress look. Money tools can feel heavy, so keep it calm.
- Colour-code partners consistently: Partner A blue, Partner B green, not covered amber.
- Mobile-first, but works on desktop for the joint review session.
- Sample data: a couple with about 25 expenses (mortgage, utilities, groceries, insurance, car, subscriptions, school, holidays, home repairs).

## Out of scope for v0

- Bank connections and transaction reconciliation: reconciliation happens in the family's finance system, and the app imports its output file.
- Tracking actual spending during the year.
- More than two partners.
