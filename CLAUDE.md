# Mama Care: context for any Claude session

Read this first, then `docs/build-plan.pdf` (scope, milestones, demo script), `docs/api-contract.md` and `docs/collaboration.md`.

## What this is
Offline-first PWA + NestJS/PostgreSQL backend for maternal care coordination at HC II/III level in Uganda. The pitch is **Sun 13 Dec 2026, 16:00 (Africa/Kampala)**. The demo path is: register a mother, flag an unresolved haemoglobin result, refer her offline, sync, escalate every 15 s until the receiving desk acknowledges, then record arrival and outcome. Everything not on that path waits until after the pitch (cut order is in the build plan).

## Layout
- `apps/web`: React 19 + Vite + Tailwind 4 PWA and `/admin` routes. Screens come from the Figma Make code (`src/App.tsx`, `src/data.ts`). Offline store and outbox in `src/lib`.
- `apps/api`: NestJS + Prisma. Entrypoints `main.ts` (API) and `worker.ts` (escalation worker).
- `packages/shared`: zod schemas, types, referral state machine, risk rules. **The contract between web and api.**
- Source documents: `docs/` (build plan, and the SRS/SDD/diagrams if added).

## Rules that are not negotiable
1. **Synthetic data only** until the D7 legal review. Never add real patient data, in code, seeds, fixtures or screenshots.
2. **Roles are checked on the server** on every request. The phone only displays what the server returns.
3. **Push and SMS carry no patient detail**: facility name and a short reference code only.
4. **The referral engine is domain-agnostic** (`packages/shared`, `apps/api/src/referral`): no maternal fields in it.
5. **Flags inform, clinicians decide.** The risk engine returns flags only and can never block a workflow. A missing required result is its own `UNRESOLVED` flag, never silence.
6. **Escalation state lives in the database**, never in memory. Timers come from the server; the clock is injectable for tests.
7. **Clinical thresholds are provisional** (`packages/shared/src/risk/default-rules.ts`). Do not present them as validated.
8. Secrets come from environment variables, never the repo. `.env` is git-ignored.
9. **HIV and syphilis results are sensitive** (`SENSITIVE_CODES` in `contract.ts`). Staff at her facility see them, and they travel in the encrypted referral payload to the receiving clinician. Never put them in SMS or push, the family view, a cross-facility lookup summary, or audit detail. **One more path, by her own specific choice:** the full shared record (`GET /mothers/:id/shared`) includes them only when the mother herself agreed to exactly that (`includeSensitive`), never through a next of kin's consent or emergency access.
10. **A mother is found at another facility only by an exact identifier** (Mama Care ID `MC-XXXX-XXXX` or national ID) through `POST /mothers/lookup`, which returns a summary and is audited. No name search or browsing across facilities, and records are never merged automatically. **Her full history opens only with consent** (`/mothers/:id/access/*`): a one-time code to her own phone, or to a next of kin only when she cannot answer (with a reason, for 14 days), or audited emergency access (24 hours, the in-charge alerted). Read-only, time-limited, every view logged, and she can see and end it from her app.
11. **The community is anonymous and never clinical.** A post or reply shows a mother only as her handle (`Mama-4821`), never her name, phone, facility, Mama Care ID or anything from her record; the author's id stays on the server (ownership and moderation). A nurse or doctor badge comes from the caller's role on the server, never from the request. Posts and replies cannot carry phone numbers, emails, links or IDs. Reply notices are in-app only: no SMS and no push, and no words from the reply. Danger-sign wording (provisional) only adds a banner and never blocks a post. Next of kin read and cannot write. Moderation (hide, restore, dismiss) is for staff, and the audit log holds ids, never the text.

## Commands
```bash
pnpm install && pnpm build:shared
pnpm db:up && pnpm db:migrate && pnpm db:seed   # Postgres on localhost:5434
pnpm dev:api | pnpm dev:worker | pnpm dev:web
pnpm test && pnpm typecheck
```
Rebuild `packages/shared` (`pnpm build:shared`) after changing it; api and web consume its `dist`.

## Gotchas
- Prisma refuses `migrate reset` from an agent without the owner's consent. Use `prisma migrate diff --script` + `migrate deploy`, or ask the owner.
- Local Postgres uses port 5434 (5432 and 5433 are taken on the owner's machine).
- pnpm 12 blocks dependency build scripts; allowed ones are listed under `allowBuilds` in `pnpm-workspace.yaml`.
- Referral endpoints trust `actorId` from the body until M1 (auth) lands. Do not expose publicly before then.

## The contract is executable (do not deviate)
`packages/shared/src/contract.ts` holds the exact JSON shapes (zod) for every route and `ROUTES`. `docs/api-contract.md` is the human-readable version.
- **Backend:** every route's real response must pass `assertContract('<METHOD> <path>', 'response', body)` in a test, and every request body must parse with the route's request schema. Do not add, rename or retype a field without changing `contract.ts` first.
- **Web:** the mock in `apps/web/src/api/mock.ts` is tested against the same schemas, so what the frontend expects is checked on every PR.
- The backend is **online-only**: there are no sync endpoints. The web app replays its offline outbox through the normal routes with idempotency keys. See `docs/backend-handoff.md`.
- A change to `contract.ts` or `docs/api-contract.md` needs a PR reviewed by **both** owners (CODEOWNERS enforces it). CI (`.github/workflows/ci.yml`) runs typecheck and tests on every PR.

## Working agreement
See `docs/collaboration.md`: one owner per package, short branches per milestone, PRs to `master`, one owner for the Prisma schema and migrations, shared package changed by one person at a time.
