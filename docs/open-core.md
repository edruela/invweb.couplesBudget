# Open core: open-source app and hosted service

Couples Budget is **open core**:

- **This repository** is the complete, self-hostable app, licensed **AGPL-3.0-only** (`LICENSE`,
  `NOTICE`). Families can run it themselves with the `local` key provider or their own KMS.
- **The hosted service (SaaS)** runs the same code plus **premium features** from a separate,
  private package under a proprietary licence. Premium code never lives in this repository.

## Rules for the boundary

1. **The core never imports premium code.** Premium modules plug into extension points the core
   defines, the same way key providers plug into `KeyProvider` (`docs/encryption.md`).
2. **Extension points are added when the first premium feature needs them**, not before. Expected
   shape: a feature registry (`can(family, "feature")`, checked on the server), server hooks, and
   optional UI slots. They are part of the open core and documented here when added.
3. **The open-source build runs fully without the premium package.** Self-hosted families get every
   core feature; nothing in the core is crippled or time-limited.
4. **People never lose their own data.** If a subscription lapses, a family can still sign in, read
   and export everything; only premium features stop.
5. **Billing stays out of family data.** The hosted service stores a payment-provider customer id
   and plan status per family, never linked to encrypted budget content (`docs/encryption.md`).

## Contributions

External contributions are accepted under the CLA (`CLA.md`), so the project owner can ship them in
both the AGPL core and the hosted service. See `CONTRIBUTING.md`.

## Name and logo

"Couples Budget" and its logo are trademarks of the project owner and aren't covered by the AGPL.
Forks must use their own name and logo.

## Before making the repository public

- [ ] Scan the full git history for secrets (for example `gitleaks detect`).
- [ ] Have `CLA.md` reviewed by a lawyer; enable CLA Assistant on the repository.
- [ ] Check the product name is free to use and register the trademark.
- [ ] Enable GitHub private vulnerability reporting (`SECURITY.md`).
- [ ] Write a self-hosting guide: environment variables, key provider, email, HTTPS (passkeys need it).
