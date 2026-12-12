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

## Web status (owner: shadrack-ss), branch `web/demo-path`
Built against an in-memory mock of the contract (`apps/web/src/api/mock.ts`). Switch to the real API in `src/api/index.ts` once the routes exist.
- [x] Staff ID/phone + passphrase sign-in, roles and facility from the (mock) server, 5-minute idle lock, offline unlock
- [x] Mothers list (38), profile, ANC visit with the shared risk engine on the phone; a missing Hb raises the UNRESOLVED flag and it stays open
- [x] Referral with payload preview, encrypted outbox, NOT YET SENT banner, replay on reconnect with idempotency keys
- [x] Receiving desk with L1 to L4 live timers (15 s, repeat 2 min), acknowledge, arrive, outcome and close
- [x] Minimum admin dashboard and demo reset; sync centre with a simulate-offline switch
- [x] In-app referral alert bar and optional browser notification with no-detail text (stand-in for server Web Push)
- [x] Encrypted offline cache of mothers and referrals (survives a reload); SMS and push message log per mother, with consent-suppressed entries
- [x] Register mother (3 steps, encrypted on-phone draft, under-18 guardian, exactly two next of kin, duplicate check screen) per Figma B1 to B4
- [x] Admin console shell per Figma page 3: dashboard with live escalation timers, users and roles with invite, devices approve/deny/revoke, escalation chain editor (a saved chain changes the ladder for new referrals), audit log
- [x] Phone screens: home with due/overdue/flagged/unsent (E8), mothers list with filter chips (E2), profile with open flags and timeline (E3), flag detail with acknowledge and record-Hb that resolves the flag (C2), delivery record (E4), device needs approval (A3, demo account NEW-001), choose facility (A4), notification prompt (E6)
- [x] Figma fidelity pass (branch `web/figma-fidelity`): exact tokens (pink app bar with logo and sync tag, Inter, tile and chip colours), and rebuilt screens for sign-in (A1), unlock (A2), home (E8), mothers (E2), profile (E3), ANC flag callout (C1), new referral (C3), referral status and escalation (C4, C5), incoming referrals (D2), referral detail (D3, new), sync centre (D5)
- [x] Mother and family side built from Figma E1 and F1 to F7 (branch `web/family-side`): SMS-code sign-in, mother home, my visits, messages, my referral, get help now, daily check-in, privacy and sharing, and the restricted next-of-kin view; contract schemas and tests for every `/family/*` route
- [ ] Figma fidelity still to do: flag detail (C2), delivery (E4), message log (E5), register mother details (B1 to B4 badge placement), session expired (E7), family sign-in (E1), arrival and outcome (D4)
- [ ] Phone screens still to build: family access sign-in (E1), session expired (E7), unlock details (A2 polish)
- [ ] Admin: messages templates, reminders policy, duplicates queue, HMIS export (placeholders in the nav); phone screens B-series done, E1/E3/E4/E8 and flag detail (C2) still to build
- [ ] Real Web Push (needs server VAPID), SSE (polling every 1 s today), reminder scheduler, family access, chain editor
- [x] The mock speaks the exact wire format in `packages/shared/src/contract.ts` (UUID ids, ISO times, upper-case enums) and is tested against it (`mock.contract.test.ts`)
- [ ] Switch to the real API: add `httpApi.ts` implementing `WireApi` (`apps/web/src/api/wire.ts`) and select it in `api/index.ts`

## Known gaps
Referral endpoints still trust `actorId` from the body until M1 lands. The worker records fired steps but sends nothing until the notification service exists. Risk thresholds are provisional (SRS C7/D4). Synthetic data only (D7).
