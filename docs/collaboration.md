# Collaboration

Two people, two Claude accounts that cannot see each other. **The repo is the shared memory**: decisions go in `CLAUDE.md` or `docs/`, not in chat.

## Ownership
| Area | Owner | Notes |
|------|-------|-------|
| `apps/api`, `prisma/` (schema and migrations) | @ciscocherop (backend) | Only one person edits the Prisma schema; announce before migrating |
| `apps/web` | @shadrack-ss (web) | Screens, offline outbox, admin console |
| `packages/shared`, `docs/api-contract.md` | Contract owner: whoever is changing it, one at a time | The other pulls immediately |

Split agreed: **@ciscocherop** owns the backend and escalation engine; **@shadrack-ss** owns the PWA screens, offline outbox and admin console. See `.github/CODEOWNERS`.

## Contract first
`packages/shared` plus `docs/api-contract.md` define every route and payload. The web side builds against the contract with mock data (`src/data.ts`) until the real route exists. A change to a route or schema is a contract change: edit the contract first, open a PR, merge, then implement both sides.

## Git
- `master` is always demoable. Branch per milestone or feature (`m1-auth`, `web/register-mother`), open a PR, the other person (or their Claude) reviews, squash-merge.
- Commit small. Pull before you start and before you push.
- Never force-push `master`. Never commit `.env`, real data, or generated `dist/`.
- Each person runs their own Claude on their own package so two sessions never edit the same files. If a change must cross packages, do the shared/contract PR first.

## Handing context to the other Claude
Tell it: "Read `CLAUDE.md`, then `docs/build-plan.pdf`, `docs/api-contract.md` and `docs/roadmap.md`, and work only in <your package>." Update `docs/roadmap.md` at the end of each session so the other side sees status.

## Agreeing the endpoints
`docs/api-contract.md` is v0 and **not yet agreed**. Before building against it, both owners review it in the `contract-v0` PR: the backend owner confirms every route and payload is buildable, the web owner confirms the screens have what they need (for example the receiving-desk list, SSE timers, sync). Once merged it is frozen for the demo path (M0 to M3 plus offline); changes after that go through a PR that tags the other owner.
