# API contract (draft v1)

Status: **draft for review by the backend owner**. v0 was derived from the build plan; v1 adds everything the Figma file "Mama Care screens" needs (page 2 phone screens A1 to E8, page 3 admin desktop). Each route lists the screens that use it so either side can check coverage. Schemas live in `packages/shared/src/schemas.ts`; if this file and the schemas disagree, fix both in the same PR.

Owners: backend `ciscocherop`, web `shadrack-ss`. Priority tags come from the build plan: **demo** = on the demo path (M0 to M3 plus offline), **later** = on the cut list or after the pitch.

## Conventions

- Base path `/api` (the web dev server proxies it to Nest). JSON, TLS only. Times are ISO 8601 UTC; the web formats them in Africa/Kampala.
- **Auth:** short-lived access token in memory (`Authorization: Bearer`), refresh token in an httpOnly cookie. Every route checks the caller's role **at the facility in scope**; the phone only displays what the server returns.
- **IDs:** every row id is a client-generated UUIDv7. People-facing codes are separate server-assigned strings: mother code `M-0231`, referral code `R-0912` (the 6-character reference in SMS and push is `referenceCode`), device code `D-31`.
- **Idempotency:** every write carries `id` and `idemKey`. A repeated `idemKey` returns the earlier answer with the same status; it never creates a second row.
- **Errors:** `{ "error": { "code", "message", "issues?" } }`. `400` validation (zod issues), `401` no or expired session, `403` wrong role, facility or unapproved device, `404`, `409` invalid state transition or conflicting duplicate, `422` rule violation (for example a closure without a reason), `429` rate limited.
- **Lists:** cursor pagination, `?limit&cursor`, response `{ items, nextCursor }`. Filters are query params.
- **Time authority:** server time decides ordering and timers. `clientTime` is kept for audit only.
- **Synthetic data only** until the D7 legal review. Push and SMS bodies carry facility, urgency and a reference code, never a mother's name, diagnosis or risk level.

### Role matrix

| Role (server enum) | Shown in Figma as | Can |
|---|---|---|
| `NURSING` | Clinician | register mothers, record ANC and delivery, create referrals, view own facility |
| `CLINICAL` | Clinician, Receiving clinician | all of NURSING, plus acknowledge and close incoming referrals |
| `ADMIN` | District admin, Facility administrator | users, devices, chain, templates, reminders, audit, duplicates, HMIS export |
| `FAMILY` | Family access | read-only view of one mother (SMS-code sign-in, see E1) |

A user may hold different roles at different facilities (screen A4). Open question O1: Figma shows "Receiving clinician" as a role label; this contract treats it as `CLINICAL` at a facility that receives referrals.

## 1. Access (screens A1 to A4, E7)

| Method and route | Purpose | Screens | Priority |
|---|---|---|---|
| `POST /auth/login` | `{ identifier, passphrase, deviceId }` where identifier is staff ID or phone. Returns `{ accessToken, session }`, sets refresh cookie. If the device is not approved, still returns `200` with `session.device.status = "PENDING"` and **no data routes allowed** | A1 | demo |
| `POST /auth/refresh`, `POST /auth/logout` | Rotate or end the session | E7 | demo |
| `GET /me` | `{ user, memberships: [{ facilityId, facilityName, role }], device: { id, code, status }, serverTime }`. The UI takes role and facility only from here | A2, A4, all | demo |
| `POST /devices/register` | `{ deviceId, label }` registers this browser; creates a `PENDING` device and notifies admins | A3 | demo |
| `GET /devices/me` | `{ status: PENDING | APPROVED | REVOKED, requestedAt }` for the "Check status" button | A3 | demo |
| `POST /push/subscribe`, `DELETE /push/subscribe` | Web Push subscription (VAPID) for this device | E6 | demo |

Notes: unlocking an already provisioned device is offline and local (passphrase unwraps the data key); the server is not involved (A2). A revoked device receives `403 DEVICE_REVOKED` and the app wipes its local store (A3 footnote). Session expiry returns `401`; unsent outbox items stay on the phone (E7).

## 2. Mothers, registration, duplicates (screens B1 to B4, E2, E3, E8)

| Method and route | Purpose | Screens | Priority |
|---|---|---|---|
| `GET /mothers?q&filter&facilityId&limit&cursor` | `filter` is `all | due | overdue | flagged | unsent`; `q` matches name, mother code or village. Response also carries `counts: { all, due, overdue, flagged, unsent }` for the filter chips | E2 | demo |
| `POST /mothers` | Register: identity (name, `dateOfBirth` or `estimatedAge`, village, optional phone, language), pregnancy (`lmp`, `edd`, gravida, parity, blood group, `riskFactors[]` such as previous caesarean, multiples, chronic hypertension), consent (`smsMother`, `shareWithKin`, `postnatalFollowUp`, `consentedBy`, `readAloud`), exactly two next of kin. Under 18 requires `guardian` (see below). Creates mother, pregnancy episode, contacts schedule and consent rows in one transaction | B1 to B3 | demo |
| `POST /mothers/duplicate-check` | Same body subset (name, village, dob or age, phone). Returns candidates `{ motherId, motherCode, score, band: STRONG | POSSIBLE, ageYears, village, phoneEnds, lastSeenFacility, lastSeenAt, edd }` with limited detail until confirmed. Never merges | B4 | later |
| `GET /mothers/:id` | Profile: demographics, `openFlags[]`, next of kin and consent summary, `timeline[]` (referrals, ANC contacts, reminders, messages), latest observations. **Writes an audit entry** | E3 | demo |
| `POST /mothers/:id/link-duplicate` | `{ duplicateOfId, reason }`. Records the link; both rows kept | B4, Duplicates | later |
| `GET /home/summary?facilityId` | `{ counts: { dueToday, overdue, flagged, unsent }, referralInProgress?: { referralId, motherName, toFacility, level, acknowledged }, today: [{ motherId, name, label, time }] }` | E8 | demo |

Under-18 (B1): `guardian: { name, phone, relationship, consentGiven }` required; a missing guardian returns `422` but must **never delay an emergency referral** (REG-13). Drafts are kept on the phone only; the draft badge is a local concern.

Open question O2: Figma B2 has an LMP field and an EDD. Server computes EDD from LMP when only LMP is sent, and keeps the clinician-entered EDD if both are present.

## 3. ANC, risk flags, delivery (screens C1, C2, E4)

| Method and route | Purpose | Screens | Priority |
|---|---|---|---|
| `POST /episodes/:id/contacts` | Record an ANC contact with `observations[]` (`code`, `value`, `unit`, `resultStatus`: `RECORDED | PENDING | NOT_PERFORMED`; a blank result is invalid), danger signs, `kinAttended`. The server **re-runs the shared risk rules** and returns `{ contact, flags[] }`; it is the authority, the phone result is advisory | C1 | demo |
| `GET /episodes/:id/flags` | Open and resolved flags with `ruleCode`, `ruleVersion`, `kind` (`FINDING | UNRESOLVED`), `severity`, `evidence`, `raisedAt`, `acknowledgedBy` | E3 | demo |
| `GET /flags/:id` | Flag detail for C2: why it fired, the data that fired it, the rule text and version, repeat-reminder cadence, status (open, acknowledged, resolved), who saw it | C2 | later |
| `POST /flags/:id/acknowledge` | A clinician acknowledges having seen it. Flags inform; this never blocks a workflow (RISK-8) | C2 | later |
| `POST /episodes/:id/observations` | Record a late result (for example Hb) against a contact; resolves an `UNRESOLVED` flag | C2 "Record haemoglobin now" | demo |
| `POST /episodes/:id/delivery` | One delivery or outcome event: date and time, place, mode, baby (weight, outcome), mother outcome, complications. A loss event closes the episode and cancels messages that assume a continuing pregnancy (MSG-14). Saving starts the postnatal schedule (day 3, 7, 42) | E4 | later |
| `GET /rules` | Current versioned rule set (read-only for clinicians, edited by admins) | C2 | later |

## 4. Referral and escalation (screens C3 to C5, D1 to D4)

State machine: `CREATED, QUEUED, DISPATCHED, DELIVERED, ESCALATING, ACKNOWLEDGED, ARRIVED, CLOSED, CLOSED_NOT_ARRIVED, CLOSED_UNACKNOWLEDGED` (`packages/shared/src/referral-state.ts`). The server is the only authority on state; clients send events. The clock (T0) starts when the server accepts the referral.

| Method and route | Purpose | Screens | Priority |
|---|---|---|---|
| `POST /referrals` | `createReferralSchema`: episode, to facility, urgency (`ROUTINE | URGENT | EMERGENCY`), reason, typed payload. Payload encrypted at rest. Creates the escalation steps in the same transaction. **Live (no auth yet)** | C3 | demo |
| `GET /referrals?direction=in|out&facilityId&state` | Lists for the receiving desk and sender, each row with `state`, `level`, `cycle`, `nextDueAt`, `referenceCode`, mother summary (name, age) for authorised roles only | D2, C4 | demo |
| `GET /referrals/:id` | Detail incl. decrypted payload (receiving facility only), `sentBy`, `sendingFacility`, steps below, who acknowledged and when. **Writes an audit entry** | D3, C4 | demo |
| `GET /referrals/:id/escalation` | `{ levels: [{ level, label, who, channels, offsetSeconds, firedAt?, status: DELIVERED | PENDING | CANCELLED }], nextDueAt, repeatEverySeconds }` for the C5 ladder | C5 | demo |
| `POST /referrals/:id/acknowledge` | First acknowledgement cancels every pending step and tells the referrer who and when. A repeat is a no-op. Also accepted by **SMS reply** `ACK {code}` from a registered number (see Inbound SMS). **Live (no auth yet)** | D2, D3, D1 | demo |
| `POST /referrals/:id/arrive` | Mark arrived (only from ACKNOWLEDGED) | D4 | demo |
| `POST /referrals/:id/close` | `{ outcome, result, note? }`; outcome is one of admitted, discharged, transferred, delivered, other. Closing is human and records who and why. **Live (close without `result` today)** | D4 | demo |
| `GET /referrals/stream` | Server-sent events (`text/event-stream`). Event `referral` with `{ id, state, level, cycle, nextDueAt, acknowledgedBy? }`. The web falls back to polling every second until this exists | D2, C5 | demo |

Escalation defaults (confirmed by the plan): L1 at 0 s, then +15 s per level to L4, then the whole chain repeats every 2 minutes. Figma C5 shows L4 as "Ambulance coordinator" with channels "Push + SMS + call"; the SRS puts ambulance coordination in a later phase, so v1 treats L4 as a configurable contact whose label is free text (O3).

Alert content (D1, SMS, push): `Urgent referral incoming. From {from_facility}. Details are hidden until you unlock the app.` plus `referenceCode`. No names, diagnosis or risk level.

## 5. Sync (screen D5)

| Method and route | Purpose | Priority |
|---|---|---|
| `POST /sync/push` | `{ entries: OutboxEntry[] }` in order; returns `EntryResult[]` per entry (`accepted` with `syncSeq`, `rejected` with reason, `conflicted`). Priority lane (referral, acknowledgement, closure) is sent as its own small request ahead of batches | demo |
| `GET /sync/pull?cursor&limit` | Changes after `syncSeq`, one page at a time; the client stores the new cursor in the same local transaction that applies the page | demo |
| `GET /sync/status` | `{ lastSyncedAt, serverTime }` for "Last synced" and clock-skew display | demo |

Conflict policy as in the SDD section 5.4 (append-only rows union; contact fields later-server-wins with audit; EDD, blood group and obstetric history never auto-merged; consent append-only; referral state server-decided).

## 6. Messages and reminders (screens E5, Admin Messages and Reminders)

| Method and route | Purpose | Screens | Priority |
|---|---|---|---|
| `GET /mothers/:id/messages` | Per-mother log: `{ at, recipient (Mother, Next of kin, Receiving desk), channel, text, status: QUEUED | SENT | DELIVERED | FAILED_RETRIED | HELD_QUIET_HOURS | SUPPRESSED, reason? }`. `SUPPRESSED` is used when consent is missing (MSG-10) | E5 | demo |
| `GET /admin/templates` | Message templates per type and language | Admin Messages | later |
| `PUT /admin/templates/:type/:language` | `{ body }`; server checks the banned-content list (no condition names, results or risk level) before activating; versioned | Admin Messages | later |
| `GET /admin/reminder-policy`, `PUT /admin/reminder-policy` | Rows: reminder, who, when, channel, quiet hours, status (on, off, draft). Offsets and counts come from MoH guidance (D4) and are configuration | Admin Reminders | later |
| `POST /sms/inbound` | Gateway webhook. Accepts `ACK {code}` only from a phone number registered to a user at the receiving facility; `STOP` records a consent revocation for that number; anything else is logged and ignored. Rate limited | D1 | demo |

Template placeholders (Admin Messages): `{from_facility}`, `{code}`, `{mother}`, `{kin}`, `{facility}`, `{date}`. SMS is sent by the server through the provider interface (mock adapter for the demo); the PWA cannot send SMS itself.

## 7. Admin console (page 3)

| Method and route | Purpose | Screen | Priority |
|---|---|---|---|
| `GET /admin/dashboard?range&districtId` | `{ referralsSent: { total, today }, ackUnder60s: { count, pct }, openEscalating, unresolvedHbFlags: { flags, mothers }, unsentOfflineItems: { items, devices }, escalatingNow: [{ referralId, mother, from, to, level, levelLabel, nextDueAt }], facilityActivity: [{ facilityId, name, referrals }], needsAttention: [{ type, label }] }`; live timers come from the SSE stream | Dashboard | demo |
| `GET /admin/users?q&facilityId&role&status`, `POST /admin/users` (invite), `PATCH /admin/users/:id`, `GET /admin/users/export.csv` | Users and roles; staff ID, phone, per-facility roles, status (active, invited, disabled), last active. Users never pick their own role or facility | Users and roles | demo |
| `GET /admin/devices?status`, `POST /admin/devices/:id/approve`, `/deny`, `/revoke` | Approve before a phone can hold patient data; revoke wipes it on next contact (also by push to the service worker) | Devices | demo |
| `GET /admin/chains/:facilityId/:type`, `PUT /admin/chains/:facilityId/:type` | Chain per facility and referral type (`URGENT | ROUTINE | MENTAL_HEALTH`): levels `{ level, label, userIds or role, channels (PUSH, SMS, CALL), offsetSeconds }`, `repeatEverySeconds`, `acknowledgeBySms: boolean`. Saving versions the chain; running referrals keep the version they started with | Escalation chain | demo |
| `GET /admin/audit?q&range&userId&action&cursor`, `GET /admin/audit/export.csv` | Append-only, hash-chained: `{ at, user, action, record, device, result }`. Every read and write of a mother's record and every admin action is logged | Audit log | demo |
| `GET /admin/audit/verify` | Walks the hash chain and reports the first break, if any | Audit log | later |
| `GET /admin/duplicates?status`, `GET /admin/duplicates/:id`, `POST /admin/duplicates/:id/resolve` | Queue of probable duplicates with match percent and a side-by-side comparison; `resolve` takes `{ decision: LINK | DIFFERENT_PERSON | TRANSFER }`. Nothing merges without a person confirming | Duplicates | later |
| `GET /admin/hmis/exports`, `POST /admin/hmis/exports`, `GET /admin/hmis/exports/:id/download` | Generate a monthly district CSV (period, facilities, format, indicators: ANC 1st and 4th visits, referrals sent and acknowledged, median time to acknowledge, Hb tested at visit, postnatal within 7 days). No names, no phone numbers | HMIS export | later |
| `POST /admin/demo/reset` | Restore the seeded demo state (demo environments only; `403` elsewhere) | Dashboard (demo) | demo |

## 8. Family access (screen E1)

| Method and route | Purpose | Priority |
|---|---|---|
| `POST /family/request-code` | `{ phone }`; sends a 6-digit SMS code if the number belongs to a mother or a consented next of kin. Always answers `202` to avoid revealing which numbers exist; rate limited | later |
| `POST /family/verify` | `{ phone, code }`, returns a `FAMILY` session limited to one mother | later |
| `GET /family/me` | Read-only view limited to what the mother agreed to share (referral made, facility, urgency, instructions, reminders); never diagnoses, measurements or mood screening | later |

## 9. Real-time and push

- **SSE** `GET /referrals/stream` and `GET /admin/stream`: server-derived timers, so a phone clock is never trusted.
- **Web Push (VAPID):** sent by the server with escalation-level alerts in parallel with SMS; payload is the no-detail text above. Opening the notification requires unlock first.

## Open questions for the backend owner

| # | Question | Why it matters |
|---|---|---|
| O1 | Is "Receiving clinician" a separate role or `CLINICAL` at a receiving facility? | Role matrix and guards |
| O2 | LMP versus EDD precedence on registration | B2 form validation |
| O3 | L4 "Ambulance coordinator" with a call channel: label only, or a real integration? | SRS defers ambulance coordination |
| O4 | Mother codes (`M-0231`) and referral codes (`R-0912`): per facility or per district sequence? | Uniqueness across offline creation |
| O5 | Does the family SMS code reuse the same SMS provider interface? | D1 SMS gateway not selected |
| O6 | Dashboard `range` and `districtId`: is a district a first-class entity, or derived from the facility list? | Admin dashboard scope |

## Enforced by schema today

`packages/shared/src/contract.ts` `ROUTES` has request and response schemas for: login, mothers list, referrals (list, create, acknowledge, arrive, close), visits, per-mother messages, **mother registration, duplicate check, admin dashboard, users (list, invite), devices (list, approve, deny, revoke), escalation chain (get, put) and audit log**. The web mock is tested against all of them. Routes in this document without a schema yet (home summary, flags, delivery, templates, reminder policy, duplicates queue, HMIS export, family access) are agreed in prose only; add the schema to `contract.ts` in the same PR that implements them.

## Change log

- v1.2: schemas added for `GET /home/summary`, `GET /flags/:id`, `POST /flags/:id/acknowledge`, `POST /mothers/:id/observations`, `POST /mothers/:id/delivery`, `GET /mothers/:id/timeline`, `GET /devices/me`. `motherWire` now has required `code` and `dueStatus` (`ON_TRACK | DUE | OVERDUE`) and optional `delivered`; flags carry optional `id` and `status`; `sessionWire` has an optional `device` (a `PENDING` device may sign in but must receive `403` on data routes).
- v1.1: schemas added for registration (`registerMotherRequest`, exactly two next of kin, guardian when under 18), duplicate check, and the admin routes listed above; `GET /admin/chains/:facilityId/:type` now path-style to match `PUT`.
- v1: added access and device flow, registration and duplicates, flag detail and acknowledge, delivery, escalation ladder detail, sync centre, message log statuses, full admin console, family access, SSE and push; role matrix; open questions.
- v0: initial list from the build plan (merged in #1 without a backend review).
