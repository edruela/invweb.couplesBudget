# Couples Budget

Plan your household budget for the year as a couple: each partner plans privately first, then you
sit down together, settle the differences, and both approve one family budget.

![A walkthrough: sign in, import the year's expenses, commit, plan on the board, review together, approve](docs/images/walkthrough.gif)

## What it does

Visitors who aren't signed in land on a public page at `/` that explains the four steps, plays
the walkthrough and links to sign-in; signed-in partners go to their dashboard, or to onboarding until they belong to a family.

Money is split into two buckets: **regular expenses**, paid every month, and **special projects**,
paid once a year. The year follows four steps.

**Setup: import the year's expenses.** One partner uploads a CSV from the family's finance system
(one row per category and subcategory; see [the sample file](fixtures/budget-import-template.csv)).
Every row is checked and shown in a preview before anything is saved. Each row becomes an
expense card in both partners' backlog.

![The import preview: 25 rows ready, totals per bucket, and the trend against last year](docs/images/02-import-preview.png)

**Step 1 · Commit.** Each partner decides, on their own, how much they put in every month and every
year.

![Daniel's commitment: a monthly and an annual contribution](docs/images/04-commitment.png)

**Step 2 · Plan on the board.** Each partner takes the expenses they'll cover, by dragging a card
into a lane or with its Add button, and works by keyboard and on touch screens too. A meter shows how full each bucket is:
amber from 85%, red over budget. Until the joint review, partners never see each other's amounts:
the expenses the other partner took only show as "Taken by …".

![The board: backlog, regular expenses and special projects, with bucket meters](docs/images/05-board.png)

<img src="docs/images/06-board-mobile.png" alt="The board on a phone: the lanes stack, and Daniel's expense shows as taken" width="260" align="right">

On a phone the three lanes stack, and every card keeps an Add or Return button as an alternative
to dragging.

**Step 3 · Joint review.** When both partners have submitted their board, the review opens for
both. Side by side, you cover what's left, move an expense to the other partner or split it,
change amounts, remove or add expenses. Unused regular money rolls over to special projects
(`unused per month × 12`), and every change is logged.

<br clear="right">

![The joint review: what rolls over, what's left in special projects, and what isn't covered yet](docs/images/07-review.png)

**Step 4 · Final budget.** When both partners approve, the budget is locked, with the totals per
partner, the decisions made at the review, and a PDF and CSV export. Reopening it clears both
approvals.

![The approved 2027 budget, locked, with exports](docs/images/08-final.png)

| Signing in                                                             | The family dashboard                                                                     |
| ---------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| ![Sign in with a passkey or an email link](docs/images/01-sign-in.png) | ![The dashboard: imported expenses, progress and partners](docs/images/03-dashboard.png) |

### Private by design

- **Sign in with a passkey**, or with a one-time email link on a new device. No passwords.
- **Family data is encrypted** before it reaches the database. Each family has its own key,
  unlocked by your passkey or, once per new device, by the family passphrase. See
  [docs/encryption.md](docs/encryption.md).
- **Each family is its own tenant**: every query is scoped to the signed-in partner's family.
- One currency and one language per family. Amounts are stored as whole cents; changing the
  currency only changes how they're shown.

## Run it locally

You need Node 24 (`nvm use` reads [.nvmrc](.nvmrc)) and Docker.

```sh
nvm use
cp .env.example .env    # then set AUTH_SECRET and LOCAL_KEY_PROVIDER_KEY: openssl rand -base64 32
npm install
npm run db:up           # Postgres 17 in Docker
npm run db:migrate
npm run db:seed         # demo family: Daniel and Maria Rivera, 2027, from the sample file
npm run dev             # http://localhost:3000
```

**Signing in.** Without `EMAIL_SERVER`, the magic sign-in link is printed in the terminal running
`npm run dev`. Sign in as `daniel@example.com` or `maria@example.com`, create a passkey, and
unlock the family once with the demo passphrase from `DEMO_FAMILY_PASSPHRASE` in `.env`
(`rivera family demo 2027` in `.env.example`). Any other email address creates a new account,
which can start its own family.

Keep `LOCAL_KEY_PROVIDER_KEY` safe: without it nothing in the database can be read. Cloud key
providers (Google Cloud KMS, AWS KMS) are described in [docs/key-providers.md](docs/key-providers.md).

### Commands

| Command                                   | What it does                                                                                                                                           |
| ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `npm run dev`                             | Start the app on http://localhost:3000                                                                                                                 |
| `npm run db:up` / `npm run db:down`       | Start or stop Postgres in Docker                                                                                                                       |
| `npm run db:migrate`                      | Run the Prisma migrations (`npm run db:deploy` applies them without prompting)                                                                         |
| `npm run db:seed`                         | Seed the demo family                                                                                                                                   |
| `npm run lint` / `npm run typecheck`      | ESLint and TypeScript                                                                                                                                  |
| `npm run format` / `npm run format:check` | Prettier                                                                                                                                               |
| `npm test`                                | Unit tests (`*.test.ts`) and database tests (`*.int.test.ts`; needs `db:up`)                                                                           |
| `npm run test:e2e`                        | Playwright end-to-end tests, desktop and mobile                                                                                                        |
| `npm run docs:screenshots`                | Regenerate the screenshots and walkthrough in this README and copy the ones the landing page uses to `src/assets/landing/` (needs `db:up`)             |
| `npm run security`                        | Security scans in Docker: Semgrep on our code, Trivy on npm dependencies and Terraform, Gitleaks over the git history; reports in `.security-reports/` |
| `scripts/set-database-url.sh [dev\|prod]` | Store a Neon connection string as a deploy environment's `DATABASE_URL` secret                                                                         |

Every pull request runs lint, format, typecheck, the unit and database tests, a production build,
the end-to-end tests and the security scans (see
[Security checks](infra/README.md#security-checks): what runs where, what blocks, and how to add
an exception).

## Deploy

The app runs on **Google Cloud Run** with **Neon** Postgres, **Cloud KMS** for the encryption
keys and **Amazon SES** for sign-in emails. Terraform in [`infra/`](infra/) describes it, and
GitHub Actions deploys it:

| Environment | Deployed when                                  |
| ----------- | ---------------------------------------------- |
| dev         | every push to `main`, after CI passes          |
| prod        | a GitHub release is published, after CI passes |

Deploys authenticate to Google Cloud with OIDC (no stored keys), apply Terraform, build and scan the image
(a failed scan stops the deploy), push it, run the migrations and roll out the new revision. The one-time setup per environment (GCP
project, Neon, SES, GitHub settings, custom domain) is in [infra/README.md](infra/README.md).

## Built with

Next.js (App Router) and TypeScript, PostgreSQL with Prisma, Auth.js (email links) and WebAuthn
passkeys with the PRF extension, Tailwind CSS, dnd-kit, next-intl, Zod, Vitest and Playwright.

## Project layout

| Path                | What's there                                                                             |
| ------------------- | ---------------------------------------------------------------------------------------- |
| `src/app/`          | Pages and API routes (Next.js App Router)                                                |
| `src/domain/`       | Pure domain logic with unit tests: totals, roll-over, CSV validation, the board          |
| `src/server/`       | Server services: data access, sessions, passkeys, encryption                             |
| `src/components/`   | Shared UI components                                                                     |
| `src/assets/`       | Images bundled into the app (the landing page's screenshots, copied from `docs/images/`) |
| `src/config/`       | Static settings, such as the project's source, license and sponsor links                 |
| `messages/en.json`  | Every UI string, by screen                                                               |
| `prisma/`           | Schema, migrations and the demo seed                                                     |
| `e2e/`              | Playwright end-to-end tests                                                              |
| `infra/`            | Terraform and the deployment guide                                                       |
| `docs/`             | Requirements, build plan, encryption and key providers, README screenshots               |
| `design-reference/` | Clickable mock screens the UI is built from                                              |

## Documentation

- [docs/requirements.md](docs/requirements.md): how the product behaves (the source of truth)
- [docs/build-plan.md](docs/build-plan.md): milestones, data model and acceptance criteria
- [docs/encryption.md](docs/encryption.md) and [docs/key-providers.md](docs/key-providers.md):
  how family data is encrypted and where the keys live
- [infra/README.md](infra/README.md): deployment
- [CLAUDE.md](CLAUDE.md): domain rules and conventions for anyone (or any AI agent) changing the code

**Keeping these docs current.** When Claude Code works in this repository, a Stop hook
([.claude/hooks/docs-sync.sh](.claude/hooks/docs-sync.sh)) notices when code changed on the
branch since the documentation was last reviewed. It then asks for a review by the `docs-keeper`
agent ([.claude/agents/docs-keeper.md](.claude/agents/docs-keeper.md)), which follows the
`update-docs` skill ([.claude/skills/update-docs/SKILL.md](.claude/skills/update-docs/SKILL.md)):
it checks the README, `docs/`, `infra/README.md` and the commands in `CLAUDE.md` against the
change, regenerates the screenshots when screens changed, and records the review.

## License

Couples Budget is free software, licensed under the [GNU Affero General Public License v3.0 only](LICENSE)
(AGPL-3.0-only). If you run a modified version as a network service, you must offer its source
code to its users. The hosted service adds premium features from a separate proprietary package;
see [docs/open-core.md](docs/open-core.md). Contributions are welcome under the [CLA](CLA.md);
see [CONTRIBUTING.md](CONTRIBUTING.md). Report security issues privately as described in
[SECURITY.md](SECURITY.md).

## Support the project

If Couples Budget helps you, you can support its development through
[GitHub Sponsors](https://github.com/sponsors/edruela).
