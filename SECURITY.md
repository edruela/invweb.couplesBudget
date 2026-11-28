# Security policy

Couples Budget holds families' financial plans, so we take reports seriously.

## Reporting a vulnerability

Please **don't open a public issue**. Report it privately through GitHub:
**Security → Report a vulnerability** on this repository (GitHub private vulnerability
reporting). Include steps to reproduce, the impact you expect, and any proof of concept.

We aim to acknowledge reports within 3 working days and to agree on a disclosure date with you.
We'll credit you in the advisory unless you'd rather stay anonymous.

## Scope

In scope: this repository's code, including the encryption design in `docs/encryption.md`
(family keys, passkey PRF unlocking, key-provider adapters), tenant isolation between families,
authentication, and the import, board, review and export features.

Out of scope: denial of service through volume, social engineering, and vulnerabilities in
third-party services or self-hosted deployments' own infrastructure.

## Supported versions

Security fixes go into the latest release on `main`. Self-hosters should keep up to date.
