# Family encryption with passkeys

Status: agreed with the product owner on 2026-11-28. This document is the contract the
implementation follows. Change it first if the design changes.

## Goals

- Every piece of family content saved in the database is encrypted with a key that belongs to
  that family.
- Day to day, nobody types a secret: a partner signs in with their **passkey** (Face ID,
  fingerprint, device PIN) and the family data unlocks invisibly.
- A **family passphrase** is set once, when the family is created, as the recovery secret. It
  cannot be changed. It is typed only when a partner joins and when a device has no passkey
  for this family yet.
- The key that protects family keys lives in an external **key provider** (Google Cloud KMS,
  AWS KMS, Vault, …) behind a generic adapter. Swapping the provider must not touch the rest of
  the system.
- Passkeys are mandatory. A device or credential manager without the WebAuthn **PRF**
  extension can't be used; the user gets a page recommending ones that work.

Non-goals: protecting against someone who controls the running server *and* a signed-in,
unlocked session (the server must decrypt to compute totals). Changing the passphrase.

## Key hierarchy

```
key provider master key (never leaves the provider: KMS, HSM, local file in dev)
  └─ wraps → inner-wrapped family key
               ├─ per passkey:   AES-GCM(HKDF(PRF output), family key)
               └─ recovery copy: AES-GCM(Argon2id(passphrase), family key)
family key (32 random bytes, one per family, never stored in plain text)
  ├─ HKDF "data"   → AES-256-GCM key for every encrypted column
  └─ HKDF "lookup" → HMAC-SHA-256 key for blind indexes (expense line key)
app key (32 random bytes, one per installation, wrapped by the key provider)
  ├─ HKDF "data"   → encrypts people's names and emails (needed before a user has a family)
  └─ HKDF "lookup" → HMAC of the normalized email, used to find users and invites
```

Reading family data needs the key provider **and** one of: a partner's passkey, or the
passphrase. A stolen database (even with a provider credential) is useless without one of those;
a guessed passphrase is useless without the provider.

## Key provider adapter

`src/server/crypto/key-provider.ts` defines the interface; adapters live in
`src/server/crypto/providers/`. Configuration chooses the adapter for new wraps
(`KEY_PROVIDER=local|gcp-kms|aws-kms`); unwrapping uses the provider recorded in the wrapped key,
so data wrapped by an old provider keeps working after a switch.

```ts
export interface KeyContext {
  purpose: "family-key" | "app-key";
  /** Bound into the wrap as additional authenticated data / encryption context. */
  familyId?: string;
}

export interface WrappedKey {
  provider: string; // adapter id, e.g. "local", "gcp-kms"
  keyRef: string; // provider key name/version, e.g. a KMS key version resource name
  ciphertext: string; // base64url
}

export interface KeyProvider {
  readonly id: string;
  wrap(plaintext: Uint8Array, context: KeyContext): Promise<WrappedKey>;
  unwrap(wrapped: WrappedKey, context: KeyContext): Promise<Uint8Array>;
}
```

Adapters shipped:

| id | Use | Config |
| --- | --- | --- |
| `local` | Development, tests, single-server installs | `LOCAL_KEY_PROVIDER_KEY` (base64, 32 bytes) or `LOCAL_KEY_PROVIDER_FILE` |
| `gcp-kms` | Google Cloud KMS (`@google-cloud/kms`, AAD = context) | `GCP_KMS_KEY_NAME` (projects/…/cryptoKeys/…) + application default credentials |
| `aws-kms` | AWS KMS (`@aws-sdk/client-kms`, EncryptionContext = context) | `AWS_KMS_KEY_ID`, standard AWS credentials |

Cloud adapters are unit-tested against mocked clients. Adding another provider = one file plus a
registry entry.

## Crypto primitives (`src/server/crypto/`)

- AES-256-GCM, 12-byte random nonce, 16-byte tag, from `node:crypto`.
- Ciphertext text format: `v1.<base64url(nonce ‖ ciphertext ‖ tag)>`.
- **Additional authenticated data** binds every value to where it belongs:
  `<table>.<column>|<familyId>|<rowId>` (rowId where the row id is known before insert; ids
  are generated in app code with `cuid()` for this). A ciphertext copied to another row,
  column or family fails to decrypt.
- Numbers are encrypted as their decimal string; JSON as its serialized string.
- HKDF-SHA-256 derives sub-keys; info strings are versioned (`couples-budget/v1/data`, …).
- Argon2id for the passphrase (`@node-rs/argon2`): memory 64 MiB, iterations 3,
  parallelism 1, 16-byte random salt; parameters stored with the wrap.
- Passphrase rules: at least 12 characters, not all the same character, confirmed twice, with
  an explicit "I understand a lost passphrase can't be recovered" checkbox.

## What is encrypted

| Table | Encrypted (family key) | Plain (needed to run the app) |
| --- | --- | --- |
| Family | name | id, currency, language, timestamps |
| Expense | category, subcategory, amount, previousAmount, removedReason | ids, bucket, source, state, createdBy, importBatchId, timestamps; `lineKey` becomes HMAC(lookup key, normalized category + subcategory) |
| Commitment | regularMonthly, specialAnnual | ids, status, timestamps |
| Allocation | splitPercentA | ids, mode, ownerUserId, takenAt |
| ImportBatch | fileName | ids, counts, uploadedBy, createdAt |
| ReviewEvent | before, after | ids, action, createdAt |
| BudgetYear, Membership, BoardSubmission, Approval | — | everything (no content) |

| Table | Encrypted (app key) | Plain |
| --- | --- | --- |
| User | name, email (`emailHash` = HMAC for lookup, unique) | id, emailVerified, timestamps |
| Invite | email (`emailHash` for matching) | ids, tokenHash, expiry, acceptance |
| VerificationToken | identifier stored as the email hash | token, expires |

Totals, sorting and filtering on encrypted values happen in application code (they mostly did
already). The Auth.js Prisma adapter is wrapped so user lookups go through `emailHash`.

## Schema additions

- `FamilyKeyWrap`: id, familyId, kind (`recovery` | `passkey`), userId (passkey wraps),
  credentialId (passkey wraps), wrapped (JSON `WrappedKey` of the inner-wrapped key),
  kdf (JSON: Argon2 params + salt for recovery, HKDF salt for passkey), createdAt.
  One recovery wrap per family, created with the family, never replaced.
- `AppKey`: id (singleton), wrapped (JSON `WrappedKey`), createdAt.
- `Passkey`: id, userId, credentialId (unique), publicKey, counter, transports, deviceType,
  backedUp, createdAt, lastUsedAt. (No `prfSupported` column: a credential without PRF is
  refused at registration and never stored, so every stored passkey supports it.)
- `WebAuthnChallenge`: tokenHash (SHA-256 of the random `cb_webauthn` cookie that binds it to
  one browser), purpose (`registration` | `authentication`), challenge, userId (when signed
  in), expiresAt (5 minutes). Deleted when used, so each challenge works once.
- `Session`: `unlockWrapped` (family key encrypted under the per-browser unlock cookie key),
  `unlockFamilyId`.
- `Membership`: `failedUnlocks`, `unlockLockedUntil` (passphrase attempt limit: 5, then 15 min).

Pre-release: the development database is reset; no data migration. The seed creates the demo
family with the passphrase in `.env.example` (`DEMO_FAMILY_PASSPHRASE`).

## Unlocking a session

1. The partner authenticates with their passkey (WebAuthn assertion, discoverable credential,
   `@simplewebauthn/server` + `@simplewebauthn/browser`), requesting PRF with the fixed input
   `SHA-256("couples-budget/prf/v1")`.
2. The server verifies the assertion, derives the wrap key from the PRF output with HKDF
   (salt = credential id), loads that credential's `FamilyKeyWrap`, unwraps with the key
   provider, then with the derived key, and gets the family key.
3. It creates an Auth.js database session (same cookie as today) and stores the family key
   encrypted with a fresh random 32-byte **unlock key** in `Session.unlockWrapped`. The unlock
   key goes to the browser only, in an `httpOnly`, `Secure` (in production), `SameSite=Lax`
   cookie `cb_unlock`. The server never stores it.
4. Each request: session row + cookie → family key, held in memory for that request only.
   Missing or invalid → services throw `family_locked` and pages send the user to `/unlock`.
5. Signing out deletes the session (and with it `unlockWrapped`) and clears the cookie.

The PRF output reaches the server for step 2 (it must, to use the key server-side); it is
never stored or logged.

## Flows

- **New user**: email magic link (first time only) → "Create your passkey" (registration with
  PRF; refused with the device guidance page if PRF isn't returned) → onboarding.
- **Create family**: name, currency, year, family passphrase × 2 + recovery warning checkbox.
  Server generates the family key, writes the recovery wrap and the creator's passkey wrap,
  encrypts the family name, and unlocks the session.
- **Invite**: the owner shares the passphrase outside the app. The invited partner signs in
  (magic link), creates a passkey, opens the invite, enters the passphrase once → recovery wrap
  unlocks → a passkey wrap is created for them → they join, unlocked.
- **Daily**: "Sign in with passkey" (also conditional UI / autofill) → unlocked. No typing.
- **New device without that passkey**: magic link → create a passkey on this device → enter the
  passphrase once → passkey wrap for the new credential.
- **Device without PRF**: `/passkeys/unsupported` explains and recommends managers that work
  (list in `src/config/passkey-providers.ts`, easy to update). Sign-in and unlock open it as
  `/passkeys/unsupported?when=use`, which says nothing was saved or changed, and its "try again"
  link goes to `/unlock` for a signed-in user (`/passkeys/setup` after creating a passkey,
  `/signin` when signed out).

## Passkey implementation notes

Code: `src/server/passkeys/*` (server), `src/lib/passkey-client.ts` (browser),
`src/app/api/passkeys/*` (routes), `src/app/actions/unlock.ts` (onboarding, invite, unlock and
sign-out actions).

- Relying party: id and origin come from `AUTH_URL` (`http://localhost:3000` when unset).
  Registration asks for `residentKey: "required"`, `userVerification: "required"`, attestation
  `none`, and PRF; it is accepted only when the browser reports `prf.enabled` or already returns
  a PRF result. Otherwise nothing is stored and the browser goes to `/passkeys/unsupported`.
- The PRF input travels as base64url in the options and is turned into bytes by the client;
  the PRF output comes back as base64url next to the assertion and is stripped from it before
  verification. It is never stored or logged. The client accepts the output as an ArrayBuffer
  (also from another realm), a typed array or DataView, a plain array of byte numbers (some
  password-manager extensions return this) or an already base64url string; an empty output
  counts as missing PRF (`prf_missing`).
- A magic link always lands on `/passkeys/setup?device=1` ("create a passkey on this device"),
  with a "this device already has my passkey" link when the account has one.
- Passkey sign-in creates the Auth.js database session itself (same cookie name and attributes
  as Auth.js) and sets `cb_unlock` with the session's expiry at that moment. Auth.js's sliding
  session expiry can outlive the cookie; the next visit then goes to `/unlock` (one tap).
- `/unlock`: passkey first. When the newest passkey (usually the one just created on this
  device) has no wrap yet, it asks for the passphrase straight away. The passphrase form needs a
  fresh assertion of that passkey (a second tap) because the PRF output is never kept between
  requests; the wrap for that credential is added in the same request.
- Family pages: `src/proxy.ts` sends a signed-in browser without `cb_unlock` to
  `/unlock?next=…`; the `(app)` layout calls `requireUnlockedActor()` for the real check.
  Otherwise the proxy copies the requested path and query into the `x-cb-request-path` request
  header (always overwriting what the browser sent; see `src/lib/request-path.ts`), so when the
  cookie no longer opens the family key, or the session has ended, `requireUnlockedActor()`
  sends the person to `/unlock?next=…` or `/signin?callbackUrl=…` for the page they opened,
  query included, instead of `/dashboard`.
- Removing a passkey (settings) also deletes its family key wrap, and the last passkey can't be
  removed.

## Services and tests

- Services take an `Actor` instead of a bare `userId`:
  ```ts
  interface Actor { userId: string; familyKey: FamilyKey | null }
  ```
  Pages and actions build it with `requireUnlockedActor()` (session + `cb_unlock`); tests build
  it with a helper that creates families through the real key code with the `local` provider.
  Services that read or write family content call `familyCrypto(actor, ctx)` which throws
  `family_locked` without a key.
- Tests cover: round trips and AAD binding (moved ciphertext fails), wrong passphrase, attempt
  limits, provider adapters (mocked cloud clients), that the database holds no plain text for
  encrypted columns (scan rows for known values), passkey wraps per credential, and the
  isolation suites with encryption on.
- E2E uses Chrome's virtual authenticator (CDP `WebAuthn.addVirtualAuthenticator` with
  `hasPrf: true`) for passkeys, plus one without PRF to check the guidance page.

## Implementation notes (data layer)

Where the code lives and the details the sections above leave open.

- `src/server/crypto/primitives.ts` (AES-GCM, HKDF, HMAC, Argon2id), `providers/` (adapters and
  registry, see `docs/key-providers.md`), `core.ts` (app key, identity cipher, family cipher, key
  wraps, session unlock, attempt limit; no `server-only`, so the seed and e2e helpers use it),
  `index.ts` (the app's bindings: `familyCrypto`, `identity`, `familyKeys`, `sessionUnlock`).
  `src/server/records.ts` lists each table's encrypted columns and their AAD names.
- Row ids are made in app code with `newId()` (`src/lib/ids.ts`): cuid-like, and later ids sort
  after earlier ones, so "oldest first, then by id" stays stable.
- AADs: family data `<table>.<column>|<familyId>|<rowId>`; user name/email
  `User.<column>|-|<userId>` (app key, no family); invite email `Invite.email|<familyId>|<inviteId>`
  (app key); recovery wrap `FamilyKeyWrap.recovery|<familyId>|recovery`; passkey wrap
  `FamilyKeyWrap.passkey|<familyId>|<credentialId>`; session unlock
  `Session.unlockWrapped|<familyId>|<base64url(SHA-256(session token))>`.
- Blind indexes are hex HMAC-SHA-256: `lineKey` = HMAC(family lookup key,
  `"expense-line:" + lower(trim(category)) + U+001F + lower(trim(subcategory))`), `emailHash` =
  HMAC(app lookup key, `"email:" + lower(trim(email))`).
- The `local` provider's `ciphertext` is the `v1.` text format; its `keyRef` is `local:` plus a
  fingerprint of the master key, so a wrong master key fails with a clear error.
- Attempt limit: an attempt is counted before the Argon2id check (parallel guesses can't exceed
  it). Wrong 1–4 → `wrong_passphrase`; the 5th wrong one and every attempt while locked →
  `unlock_locked`; a right one resets the count. Joining by invite has no membership yet, so its
  attempts are counted on the **Invite** row (`Invite.failedUnlocks`, `Invite.unlockLockedUntil`,
  migration `20261128130000_invite_unlock_attempts`).
- The invite preview can't show the family name (it is under the family key, which the invitee
  only gets with the passphrase): `getInvitePreview` returns `familyName: null`.
- `unlockWithPasskey` also returns null when the PRF output doesn't open the credential's wrap,
  so the user is asked for the passphrase once and the wrap is rewritten.
- Every family service needs an unlocked actor (`family_locked` otherwise, HTTP 423), including
  ones that only change plain columns (take, release, submit, approve, revoke an invite). Only
  `getFamilyLanguage` (the language isn't secret) and `getInvitePreview` work without the key.
- `setSessionUnlock(familyId, familyKey)` in `src/server/session.ts` stores the unlock wrap and
  sets `cb_unlock` (httpOnly, SameSite=Lax, Secure in production, no max-age: it ends with the
  browser session, the Auth.js session can outlive it and then asks for the passkey again).
