# Collaboration

Two people, two Claude accounts that cannot see each other. **The repo is the shared memory**: decisions go in `CLAUDE.md` or `docs/`, not in chat.

## Ownership
| Area | Owner | Notes |
|------|-------|-------|
| `apps/api`, `prisma/` (schema and migrations) | Backend owner (TBD) | Only one person edits the Prisma schema; announce before migrating |
| `apps/web` | Web owner (TBD) | Screens, offline outbox, admin console |
| `packages/shared`, `docs/api-contract.md` | Contract owner: whoever is changing it, one at a time | The other pulls immediately |

Suggested split: backend and escalation engine (core of the pitch) on one side; PWA screens and offline sync on the other. Fill in the names in `.github/CODEOWNERS` once agreed.

## Contract first
`packages/shared` plus `docs/api-contract.md` define every route and payload. The web side builds against the contract with mock data (`src/data.ts`) until the real route exists. A change to a route or schema is a contract change: edit the contract first, open a PR, merge, then implement both sides.

## Git
- `main` is always demoable. Branch per milestone or feature (`m1-auth`, `web/register-mother`), open a PR, the other person (or their Claude) reviews, squash-merge.
- Commit small. Pull before you start and before you push.
- Never force-push `main`. Never commit `.env`, real data, or generated `dist/`.
- Each person runs their own Claude on their own package so two sessions never edit the same files. If a change must cross packages, do the shared/contract PR first.

## Handing context to the other Claude
Tell it: "Read `CLAUDE.md`, then `docs/build-plan.pdf`, `docs/api-contract.md` and `docs/roadmap.md`, and work only in <your package>." Update `docs/roadmap.md` at the end of each session so the other side sees status.
