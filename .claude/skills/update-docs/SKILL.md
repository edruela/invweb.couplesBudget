---
name: update-docs
description: Bring the project documentation (README.md, docs/, infra/README.md, CLAUDE.md commands, README screenshots) in line with code changes on the current branch. Use after finishing any implementation, when the docs-sync Stop hook asks for a docs review, or when asked to update, refresh or check the docs or screenshots.
---

# Update the docs after a change

The documentation describes what the code does today. After any implementation, check it against
what changed on this branch, fix what is now wrong or missing, and record the review.

## 1. See what changed

```sh
.claude/hooks/docs-sync.sh --status        # changed code files on this branch
git diff "$(git merge-base HEAD origin/main)" -- <file>   # what changed in one of them
```

Read the diffs, not only the file names. A change matters to the docs when it changes something
a reader relies on: a command, a setting, a screen, a flow, a rule, an environment variable, a
deploy step.

## 2. Find the documents it affects

| What changed                                                         | Check                                                                                                                                                          |
| -------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `package.json` scripts, `scripts/`, `docker-compose.yml`, `.nvmrc`   | README "Run it locally" and "Commands"; the Commands list in `CLAUDE.md`                                                                                       |
| `.env.example`, anything reading `process.env`                       | README "Run it locally"; `infra/README.md` if production needs it                                                                                              |
| Screens or copy: `src/app/**`, `src/components/**`, `messages/*.json` | README "What it does" and the screenshots (step 4)                                                                                                             |
| Product behaviour: `src/domain/**`, `src/server/**`                  | README "What it does"; `docs/requirements.md` and `docs/build-plan.md` only describe intended behaviour: if the code now contradicts them, say so, don't rewrite them |
| Passkeys, encryption, key providers: `src/server/crypto/**`, `src/server/passkeys/**` | `docs/encryption.md`, `docs/key-providers.md`                                                                                                 |
| `infra/**`, `.github/workflows/**`, `Dockerfile`                     | `infra/README.md`; README "Deploy"                                                                                                                             |
| New top-level folder or a moved one                                  | README "Project layout"                                                                                                                                        |

`CLAUDE.md` holds the domain rules: never change a rule to match the code. If the code broke a
rule, report it instead.

## 3. Edit

- Change only what the code made wrong or left out. Don't restyle sections you didn't need to touch.
- Plain, calm, short sentences, like the rest of the docs. Name commands, files and settings
  exactly, and check they exist before writing them down.
- Never describe a feature the code doesn't have, and never add secrets or real personal data.
- Keep links working: every relative link and image path in an edited file must exist.

## 4. Screenshots (only when screens changed)

The README images in `docs/images/` are generated from the running app with the same journey as
the end-to-end tests:

```sh
npm run db:up            # Postgres must be running
npm run docs:screenshots # production build, then Playwright on port 3100 (~2 minutes)
```

It rewrites every PNG and `walkthrough.gif`, then `scripts/sync-landing-images.mjs` copies the
ones the landing page uses to `src/assets/landing/` (keep both folders in the same change). Look at the changed images before keeping them
(Read them): they must show the screen the README text says they show. If a screen was added or
removed, change `docs/screenshots/capture.spec.ts` and the README together.

## 5. Check and record

```sh
npm run format:check            # Prettier also formats Markdown
.claude/hooks/docs-sync.sh --mark
```

Record the review (`--mark`) also when nothing needed to change: that is a valid outcome.

Finish with a short list: which documents changed and why, which were checked and left alone, and
anything that needs a person (for example code that contradicts `docs/requirements.md`).
