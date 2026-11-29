# invweb.couplesBudget

Couples Budget Planner: a couple plans their household budget for the year, each partner privately first, then together.

## Getting started

```sh
nvm use                 # Node 24
cp .env.example .env    # then set AUTH_SECRET (openssl rand -base64 32)
npm install
npm run db:up           # Postgres in Docker
npm run db:migrate
npm run db:seed         # demo family: daniel@example.com / maria@example.com, 2027
npm run dev             # http://localhost:3000
```

Sign in with any email address. Without `EMAIL_SERVER`, the magic link is printed in the terminal running `npm run dev`.

## Checks

```sh
npm run lint && npm run typecheck && npm test && npm run test:e2e
```

See `CLAUDE.md` for the domain rules and `docs/` for requirements and the build plan.

## License

Couples Budget is free software, licensed under the [GNU Affero General Public License v3.0 only](LICENSE)
(AGPL-3.0-only). If you run a modified version as a network service, you must offer its source
code to its users. The hosted service adds premium features from a separate proprietary package;
see [docs/open-core.md](docs/open-core.md). Contributions are welcome under the [CLA](CLA.md);
see [CONTRIBUTING.md](CONTRIBUTING.md). Report security issues privately as described in
[SECURITY.md](SECURITY.md).
