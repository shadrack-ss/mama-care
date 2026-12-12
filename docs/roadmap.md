# Build status against the build plan

The plan (`docs/build-plan.pdf`) is authoritative for scope and order. Pitch: Sun 13 Dec 2026, 16:00 (Africa/Kampala). Cut order if M3 slips: HMIS export, duplicate queue, template editor, family access, reminder policy screen, device approval screen, Hb flag detail page. The demo path (M0 to M3 plus offline) is never cut.

## M0 Foundations
- [x] Monorepo (pnpm), Docker Compose, Postgres, Prisma schema, seed script
- [x] Typed `data.ts`, `tsc --noEmit` passes (lib ES2021)
- [x] PWA manifest and service worker shell (vite-plugin-pwa); icon is the Make favicon, **Mama Care logo not yet added**
- [ ] Public HTTPS deploy with health check (blocked: hosting choice)

## M1 Access
- [ ] Staff sign-in (argon2, JWT + httpOnly refresh), roles per facility from the server, device approval, 5-minute lock, audit on sign-in/view/change
- Done so far: User/role/device tables, `staff_id`, argon2 hashing in seed, hash-chained audit service

## M2 Register and ANC · M3 Referral and escalation
- Done so far: referral create/ack/close with row lock, escalation worker (FOR UPDATE SKIP LOCKED, L1..L4 at 15 s, repeat), state machine and RISK-4 unit tests
- [ ] Wire Make screens to the API; SSE for live timers; notification rows; fake-clock ladder integration test

## M4 Offline and push · M5 Reminders · M6 Admin console
- Done so far: encrypted Dexie store and outbox logic in `apps/web/src/lib` (not yet wired to screens)
- [ ] Everything else

## Known gaps
Referral endpoints still trust `actorId` from the body until M1 lands. The worker records fired steps but sends nothing until the notification service exists. Risk thresholds are provisional (SRS C7/D4). Synthetic data only (D7).
