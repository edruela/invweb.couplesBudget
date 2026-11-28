# Contributing

Thanks for helping make Couples Budget better.

## Before you start

- Read `CLAUDE.md` (domain rules and conventions) and `docs/` (requirements, build plan, the
  encryption design in `docs/encryption.md`, and `docs/open-core.md`).
- For anything bigger than a small fix, open an issue first so we can agree on the approach.
- Security problems: don't open a public issue. See `SECURITY.md`.

## Contributor License Agreement (CLA)

Couples Budget is open core: this repository is licensed under AGPL-3.0, and the hosted service
adds premium features from a separate, proprietary package (see `docs/open-core.md`). To be able
to ship community contributions in both, the project owner needs a licence to them beyond the
AGPL.

So before your first pull request can be merged, you'll be asked to sign the CLA in `CLA.md`.
A bot comments on your pull request with a link; signing takes one click with your GitHub
account and covers all your future contributions. You keep the copyright to your work.

## Development

```sh
nvm use                 # Node 24
cp .env.example .env    # then fill in the values described in the file
npm install
npm run db:up && npm run db:migrate && npm run db:seed
npm run dev
```

Every pull request must pass:

```sh
npm run lint && npm run typecheck && npm test && npm run test:e2e
```

Conventions that reviews check:

- Domain logic as pure functions in `src/domain/` with unit tests.
- Every query scoped through the signed-in user's family; never trust a `familyId` from the
  client. New services, actions, routes and pages must be added to the isolation test suites.
- No hard-coded UI text: everything in `messages/en.json` (the linter enforces this).
- Money as integer hundredths, never floats.
- Accessible by keyboard and touch, WCAG AA contrast, 44 px touch targets.

## Pull requests

Keep them focused, describe the why, include tests, and update the docs when behaviour changes.
By opening a pull request you confirm the contribution is your own work and that you have the
right to submit it.
