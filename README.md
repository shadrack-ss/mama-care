# Mama Care

Offline-first maternal and newborn care coordination with emergency referral escalation for Ugandan
facilities below the EMR line (HC II/III). Prototype of **version 1**, built from the SRS v0.1, the
Software Design Document and the System Diagrams.

> **Synthetic data only.** Real mothers' records must wait for the Data Protection and Privacy Act
> review (SRS D7) and signed-off consent wording. All clinical thresholds in
> `packages/risk-engine/src/default-rules.ts` are **provisional** placeholders pending review by a
> clinical advisor against MoH guidance (SRS C7, D4).

## Layout

| Path | What |
|------|------|
| `apps/pwa` | Clinician PWA: React + TypeScript, Dexie (IndexedDB) store encrypted with WebCrypto AES-GCM, outbox, service worker |
| `apps/api` | NestJS modular monolith + Prisma/PostgreSQL. Two entrypoints: API (`main.ts`) and escalation worker (`worker.ts`) |
| `packages/domain` | Domain-agnostic referral state machine, escalation ladder, sync types (SRS C4: no maternal fields) |
| `packages/risk-engine` | Rule package shared by phone and server; returns flags only, never blocks a workflow (RISK-8) |
| `docs/` | Architecture notes and the build roadmap against the SRS |

## Getting started

```bash
npm install
npm run build:packages
cp apps/api/.env.example apps/api/.env
npm run db:up
npm run db:migrate -- --name init
npm run dev:api        # http://localhost:3000/health
npm run dev:worker     # escalation worker (separate process)
npm run dev:pwa        # http://localhost:5173
```

```bash
npm test               # domain + risk-engine unit tests
npm run typecheck
```

## Key design decisions (from the SDD)

- **Phone works alone, server runs every timer.** Only the server talks to push/SMS, so only the server escalates.
- **Escalation:** each ladder level is an `escalation_step` row created in the same transaction as the referral; the worker claims due rows with `FOR UPDATE SKIP LOCKED`. Default interval 15 s, configurable per facility step.
- **Append-only clinical rows**, `result_status` NOT NULL (recorded / pending / not performed), client-generated UUIDv7 ids, `idem_key` for safe retries, `sync_seq` pull cursor.
- **Hash-chained audit log** written in the same transaction as the change it describes.
- **SMS text carries no clinical detail**; push and SMS are sent in parallel for referral alerts.

See [docs/roadmap.md](docs/roadmap.md) for what is built and what is next.
