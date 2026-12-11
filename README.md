# Mama Care

Offline-first maternal and newborn care coordination with emergency referral escalation for Ugandan
facilities below the EMR line (HC II/III). Prototype of **version 1**, built from the SRS v0.1, the
Software Design Document and the System Diagrams.

> **Synthetic data only.** Real mothers' records must wait for the Data Protection and Privacy Act
> review (SRS D7) and signed-off consent wording. All clinical thresholds in
> `packages/shared/src/risk/default-rules.ts` are **provisional** placeholders pending review by a
> clinical advisor against MoH guidance (SRS C7, D4).

## Layout

pnpm monorepo, three packages (see `docs/build-plan.pdf` for the milestone plan).

| Path | What |
|------|------|
| `apps/web` | React 19 + Vite + Tailwind 4 PWA and the `/admin` console. Extends the Figma Make screens (`src/App.tsx`, `src/data.ts`). `src/lib` holds the encrypted Dexie store and outbox |
| `apps/api` | NestJS + Prisma/PostgreSQL. Entrypoints: API (`main.ts`) and escalation worker (`worker.ts`). `prisma/seed.ts` is the demo reset |
| `packages/shared` | zod schemas and types used by both, the domain-agnostic referral state machine and the risk rule package |

## Getting started

```bash
pnpm install
pnpm build:shared
cp apps/api/.env.example apps/api/.env
pnpm db:up                 # Postgres on localhost:5434
pnpm db:migrate
pnpm db:seed               # 5 facilities, 6 staff accounts, 38 synthetic mothers
pnpm dev:api               # http://localhost:3000/health
pnpm dev:worker            # escalation worker (separate process)
pnpm dev:web               # http://localhost:5173
```

```bash
pnpm test
pnpm typecheck
```

## Review on a phone (same Wi-Fi)

```bash
pnpm dev:web -- --host
```

Open the `http://<your-laptop-IP>:5173` address Vite prints on the phone and tap a demo account (no typing). Over plain `http://<ip>` browsers hide the encryption API, so the app runs in **demo mode**: it still works, but data on the phone is stored **unencrypted** (there is no on-screen warning, to keep the UI clean). Use it with synthetic data only.

For encrypted storage on the phone, run `pnpm dev:web:lan` instead and open the `https://<ip>:5173` address (accept the self-signed certificate warning once). Push alerts and installing the app need a real HTTPS host. Before any real data is used, build with `VITE_DEMO_LOGIN=false` to remove the one-tap accounts, and serve over HTTPS only.

## Key design decisions (from the SDD)

- **Phone works alone, server runs every timer.** Only the server talks to push/SMS, so only the server escalates.
- **Escalation:** each ladder level is an `escalation_step` row created in the same transaction as the referral; the worker claims due rows with `FOR UPDATE SKIP LOCKED`. Default interval 15 s, configurable per facility step.
- **Append-only clinical rows**, `result_status` NOT NULL (recorded / pending / not performed), client-generated UUIDv7 ids, `idem_key` for safe retries, `sync_seq` pull cursor.
- **Hash-chained audit log** written in the same transaction as the change it describes.
- **SMS text carries no clinical detail**; push and SMS are sent in parallel for referral alerts.

See [docs/roadmap.md](docs/roadmap.md) for what is built and what is next.
