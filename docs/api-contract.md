# API contract (v2.13)

**The source of truth is `packages/shared/src/contract.ts`** (zod schemas and the `ROUTES` registry). This file explains it. If they disagree, the schema wins and this file is fixed in the same PR. v2 reshapes the contract around a real server after the backend owner's review: it is database-shaped, not screen-shaped.

Owners: backend `ciscocherop`, web `shadrack-ss`. Priority: **demo** = on the demo path, **later** = cut list or after the pitch. Routes marked **(schema)** have request and response schemas in `contract.ts`; the rest are agreed in prose only, and the schema is added in the PR that implements them.

## Conventions

- **The backend is online-only.** There are no sync endpoints. The web app keeps an offline outbox on the phone and, when online, replays each queued write through the normal route with its idempotency key. Nothing here assumes the server knows about phone storage.
- Base path `/api`. JSON, TLS only. Times are ISO 8601 UTC strings; dates are `YYYY-MM-DD`. The web formats for Africa/Kampala.
- **Auth:** `POST /auth/login` returns `{ accessToken, session }`; the client sends `Authorization: Bearer <accessToken>` on every other call. The server takes the acting user and role from the token, never from the body. Roles are checked **at the facility in scope** on every request.
- **IDs:** every row id is a client-generated UUIDv7. Human codes are separate, server-assigned: mother `code` (for example `M-0231`, per facility), referral `referenceCode` (6 characters, in SMS and push).
- **Idempotency:** writes that create rows carry `id` and `idemKey`; a repeated `idemKey` returns the earlier answer, never a second row. Actions on an existing row (acknowledge, arrive, close) are idempotent by state: repeating one is a no-op.
- **Errors:** every non-2xx body is `{ error: { code, message, issues? } }` (`errorResponse` in `contract.ts`). Nest needs a global exception filter to produce this. `400` validation, `401` no or expired token, `403` wrong role, facility, or device not approved, `404`, `409` invalid state transition, `422` rule violation, `429` rate limited.
- **Lists:** plain JSON arrays. No pagination in v1 (the data is small); add `?limit&cursor` later if needed. Filters are query params.
- **Time authority:** server time decides timers and ordering. `clientTime` is kept for audit only.
- **Synthetic data only** until the D7 legal review. Push and SMS bodies carry facility, urgency and a reference code, never a mother's name, diagnosis or risk level.

### Roles

| Server enum | Shown as | Can |
|---|---|---|
| `NURSING` | Clinician | register mothers, record ANC and delivery, create referrals |
| `CLINICAL` | Clinician, Receiving clinician | all of NURSING, plus acknowledge, arrive and close incoming referrals. "Receiving clinician" is `CLINICAL` at the receiving facility, not a separate role |
| `ADMIN` | Administrator | users, devices, chain, audit, demo reset |

A user may hold different roles at different facilities.

## 1. Access (screens A1, A3, A4)

| Route | Notes | Priority |
|---|---|---|
| `POST /auth/login` **(schema)** | Request `{ identifier, passphrase, deviceId? }` (staff ID or phone). Response `{ accessToken, session }` where `session = { user, memberships: [{ facilityId, facilityName, role }], device?: { code, label, status, requestedAt } }` | demo |
| `GET /me` **(schema)** | The same `session`. The UI takes role and facility only from here | demo |
| `POST /auth/logout` **(schema)** | `{ ok: true }` | demo |
| `POST /push/subscribe`, `DELETE /push/subscribe` | Web Push subscription (VAPID) | later |

There is **no device approval**: the administrator already controls who can access which facility through users and roles, so a separate phone-approval step only added delay. `sessionWire` has no `device` field.

## 2. Mothers and registration (screens B1 to B4, E2, E3, E8)

| Route | Notes | Priority |
|---|---|---|
| `GET /mothers` **(schema)** | Array of `motherWire`. Filters (`due`, `overdue`, `flagged`, search) are applied on the phone from `dueStatus` and `flags`, so no query params are required | demo |
| `POST /mothers` **(schema)** | `registerMotherRequest`: identity, pregnancy (`lmp` and/or `edd`: if `edd` is given the server keeps it, otherwise it computes LMP + 280 days), consent per purpose, **exactly two** next of kin, `guardian` when under 18 (never delays an emergency referral). Creates the mother, pregnancy episode and consent rows in one transaction. Returns `motherWire` | demo |
| `POST /mothers/lookup` **(schema)** | **v2.4.** `{ identifier }`: her **Mama Care ID** (`MC-XXXX-XXXX`, on her card) or **national ID**, exact match only, at **any** facility. For a mother who arrives without a referral. Returns `motherSummaryWire[]`: identity, facility, weeks, blood group, latest BP and Hb, latest results **without** HIV or syphilis, and flags. No visit history. NURSING or CLINICAL anywhere; ADMIN alone gets `403`. POST so the identifier never sits in a URL. Every lookup is audited (without the identifier) | demo |
| `POST /mothers/:id/access/request` **(schema)** | **v2.7. Step 1 of consent-based access to a mother registered at another facility.** `{ facilityId, via: "MOTHER" \| "KIN", kinId?, includeSensitive?, reason? }`. A one-time 6-digit code is texted to **her** phone (`MOTHER`) or to the chosen **next of kin** (`KIN`, only when she cannot answer: `kinId` and a `reason` of at least 10 characters are required, and `includeSensitive` is refused). The caller must be NURSING or CLINICAL at `facilityId`, and she must be registered elsewhere (409 otherwise). At most 5 requests an hour per mother (429). The code works once, expires in 10 minutes, five wrong tries kill it, and it is never stored (the message log keeps `******`). Response `{ challengeId, sentTo: "Mother (ends 013)", expiresInSeconds, demoCode? }` (`demoCode` only where `FAMILY_DEMO_CODES=true`) | demo |
| `POST /mothers/:id/access/grant` **(schema)** | **v2.7.** `{ challengeId, code }`, only by the person who asked. Creates a read-only grant for that facility: **90 days** (her own consent), **14 days** (a next of kin), HIV and syphilis included only for her own consent with `includeSensitive`. A next of kin's consent texts her afterwards ("a family member consented") | demo |
| `POST /mothers/:id/access/emergency` **(schema)** | **v2.7.** `{ facilityId, reason }` (reason at least 10 characters). A **24-hour** grant, never with HIV or syphilis. Alerts the facility's ADMIN users by push and SMS (facility and a reference only), texts her afterwards, and writes the audit. The reason is kept on the grant for review, never in an SMS or the audit detail | demo |
| `GET /mothers/:id/shared` **(schema)** | **v2.7.** Her full record as the other facility may read it: summary, every pregnancy with visits and results, flags, delivery, referrals (no reasons). 403 without an active grant. Read-only. Every read is audited (`mother.shared_view`) and counted | demo |
| `GET /records-access` **(schema)** | **v2.7.** Active grants held by the caller's facilities (NURSING, CLINICAL, ADMIN) with who asked and how often it was opened, for the "shared with us" list and the in-charge's review | demo |
| `GET /family/access` **(schema)**, `POST /family/access/:id/revoke` **(schema)** | **v2.7.** The mother sees which facilities can read her record, and ends any of them at once. Mother only (a next of kin gets 403) | demo |
| `POST /mothers/duplicate-check` **(schema)** | Candidates with a score and band, from the user's own facilities only (rule 10). Never merges; audited with counts only | demo |
| `GET /home/summary` **(schema)** | `{ counts: { dueToday, overdue, flagged }, referralInProgress?, today[] }`. The phone's own "unsent" count is local and not part of this | demo |
| `GET /mothers/:id/timeline` **(schema)** | Referrals, ANC contacts, flags, reminders, delivery | later |
| `GET /mothers/:id/messages` **(schema)** | Message log with status; `SUPPRESSED` when consent is missing | later |
| `POST /mothers/:id/messages` **(schema)** | **v2.8.** A nurse or doctor at her own facility texts the mother or a next of kin: `{ idemKey, to: "MOTHER" \| "KIN", kinId?, template: "VISIT_REMINDER" \| "COME_TO_CLINIC" \| "CALL_CLINIC" \| "CUSTOM", text?, visitOn? }`. `text` only with `CUSTOM` (at most 140 characters). Medical words are refused with 422 (the SMS sender blocks them: CLAUDE.md rule 3). Someone who did not agree to SMS is recorded as `SUPPRESSED` with the reason. At most 10 a day per mother (429). Idempotent on `idemKey`. Returns the message-log entry | demo |
| `GET /mothers/:id/recipients` **(schema)** | **v2.8.** Who can be texted about her (her and each next of kin) with masked phones and whether they agreed to SMS | demo |
| `GET /messages/audience?facilityId` **(schema)** | **v2.11.** Who one text to everyone at a facility would reach: `total`, `willReceive` (has a phone and agreed to texts), `noConsent`, `noPhone`, `sentToday`, `dailyLimit` (3), and `mode` (mock, demo-blocked or live) | nurse or doctor at that facility |
| `POST /messages/broadcast` **(schema)** | **v2.11.** `{ idemKey, facilityId, text 1..140 }` → `{ sent, notSent, text, mode }`. One text, prefixed `MamaCare (<facility>):`, to every mother who has a phone and agreed. The same clinical-word blocker as every SMS (422 names the word). Mothers who did not agree get nothing and no record. 3 a day per facility (429). A replay sends nothing twice. The audit entry holds the count, never the words. In a demo, only allow-listed numbers receive a real text | nurse or doctor at that facility |
| `GET /mothers/:id/profile` **(schema)** | **v2.10.** The fields her own facility may edit, with full phones: name, village, phone, language, blood group, date of birth or age, national ID, ANC card number, due date, gravida, parity, her yes to texts, and her two next of kin with ids. Another facility gets 403 | nurse or doctor at her facility |
| `PUT /mothers/:id` **(schema)** | **v2.10.** Change any of those fields (strict body, at least one; `null` clears phone, blood group, national ID, ANC card). Phones are saved as `+256XXXXXXXXX`. 409 if another mother has that number in any spelling; 422 if she would become a minor with no guardian, or a next of kin is not hers. `smsMother` appends a consent entry. Her Mama Care ID, visits and results cannot be sent (400). Audit `mother.update` lists field names only | nurse or doctor at her facility |
| `GET /community/me` **(schema)** | **v2.9.** Who I am in the community: `kind` (MOTHER, KIN, NURSING, CLINICAL, ADMIN), her `handle` (mothers only, made on first use), `canPost`, `canModerate`, `unreadNotices`. Every `/community/*` route below takes a mother or next-of-kin token **or** a staff token, except the two staff-only ones marked ⚑ | family or staff |
| `GET /community/rooms` **(schema)** | The five rooms with `postCount`; `hostRole` is set for a room hosted by nurses ("Ask a nurse") | family or staff |
| `GET /community/posts?room&q&sort&cursor` **(schema)** | A page of 20. `sort` is `new`, `top` or `unanswered`; `q` searches title and body; `cursor` is an offset. Hidden posts show only to staff and their author | family or staff |
| `GET /community/posts/:id` **(schema)** | The post and its replies (verified replies first in a hosted room, then score, then age) | family or staff |
| `POST /community/posts` **(schema)** | `{ idemKey, roomId, title 3..120, body 1..2000 }` → the post. 422 if it carries a phone, email, link or ID; 429 over 20 posts and replies an hour; 403 for next of kin and administrators; 409 if the key belongs to someone else. Author fields in the body are refused (400). Danger-sign wording sets `dangerSign` and never blocks | mother or nurse/doctor |
| `POST /community/posts/:id/replies` **(schema)** | `{ idemKey, body 1..1000, parentId? }`. One level deep. A nurse or doctor reply carries `author.verified` from their role and sets the post `answeredByStaff`. The post's author (and the parent's author) get an in-app notice | mother or nurse/doctor |
| `DELETE /community/posts/:id`, `DELETE /community/replies/:id` **(schema)** | Soft delete, author only | author |
| `PUT /community/posts/:id/vote`, `PUT /community/replies/:id/vote` **(schema)** | `{ value: -1 \| 0 \| 1 }`. One vote each; not on your own; returns the item with the new score | mother or nurse/doctor |
| `POST /community/posts/:id/report`, `POST /community/replies/:id/report` **(schema)** | `{ reason: SPAM \| MEDICAL_ADVICE \| PERSONAL_INFO \| ABUSE \| OTHER, note? }`. Once per person; three people fold it ("under review") until staff decide | mother or nurse/doctor |
| `POST /community/check` **(schema)** | `{ text }` → `{ dangerSign, labels, blocked }` so a draft can warn before sending | family or staff |
| `GET /community/notices`, `POST /community/notices/read` **(schema)** | A mother's in-app replies (`REPLY`, `STAFF_REPLY`, `HIDDEN`), newest first, with `unread`. Never SMS or push; the text never repeats the reply | mother |
| `GET /community/reports` ⚑ **(schema)** | The queue of posts and replies with open reports: count, reasons, content | staff (a mother's token gets 401) |
| `POST /community/posts/:id/moderate`, `POST /community/replies/:id/moderate` ⚑ **(schema)** | `{ action: HIDE \| UNHIDE \| DISMISS, reason? }`. HIDE needs a reason (shown to the author, who is told in-app). Audited with ids only | staff (a mother's token gets 401) |

`motherWire` is shaped like the database (see `contract.ts`): `latestBp` is `{ systolic, diastolic } | null`, `latestHb` is `{ value | null, status } | null` (a missing result is a status, never a blank), `risk` is `NONE | ELEVATED | HIGH`, `phone`, `bloodGroup` and `kin` are nullable, `edd` is an ISO date. The web adapter formats these for display.

## 3. ANC, flags, delivery (screens C1, C2, E4)

| Route | Notes | Priority |
|---|---|---|
| `POST /mothers/:id/visits` **(schema)** | An ANC contact is **observations only**: `{ id, idemKey, observations: [{ code, value?, qualitative?, unit?, resultStatus }], clientTime }`. The request is strict: a client-sent `flags` field is rejected. The server re-runs the shared risk rules and is the authority; it returns the updated `motherWire` with the flags it computed | demo |
| `POST /mothers/:id/observations` **(schema)** | A late result (for example Hb, or an HIV or syphilis lab result): `value` or `qualitative` as for visits. A recorded Hb resolves an `UNRESOLVED` Hb flag | demo |

**Tests an ANC contact can record (v2.4).** `observationCodeWire`; units default from `OBSERVATION_UNITS`.

| Code | Result | Unit |
|---|---|---|
| `BP_SYSTOLIC`, `BP_DIASTOLIC` | `value` | mmHg |
| `HB` | `value` | g/dL |
| `WEIGHT_KG` | `value` | kg |
| `HIV` **(sensitive)** | `qualitative`: `NEGATIVE` / `POSITIVE` | |
| `SYPHILIS` **(sensitive)** | `qualitative`: `NEGATIVE` / `POSITIVE` | |
| `URINE_PROTEIN` | `qualitative`: `NEGATIVE` / `TRACE` / `PLUS_1` / `PLUS_2` / `PLUS_3` | |
| `BLOOD_GLUCOSE` | `value` | mmol/L |
| `IPTP_DOSE`, `TETANUS_DOSE` | `value`: which dose was given (1, 2, 3...) | dose |
| `FETAL_HEART_RATE` | `value` | bpm |
| `FUNDAL_HEIGHT_CM` | `value` | cm |

Every result has a `resultStatus`; `PENDING` and `NOT_PERFORMED` carry no value. Sending a number for a qualitative test (or the reverse) is a `400`. `motherWire.latestResults` and the referral `payload.results` carry the latest result per test as `resultWire` `{ code, value, qualitative, unit, status, at }`.

**Sensitive results (HIV, syphilis)** are shown to staff at her facility and travel in the encrypted referral payload to the receiving clinician. They never appear in SMS or push, the family view, a lookup summary or audit detail (`SENSITIVE_CODES`). The risk rules do not yet act on the v2.4 tests: adding rules for them is a clinical decision for after the pitch.
| `GET /flags/:id` **(schema)**, `POST /flags/:id/acknowledge` **(schema)** | Flag detail; acknowledge has an **empty body**, the server records who from the token. Flags inform; the clinician decides (RISK-8) | later |
| `POST /mothers/:id/delivery` **(schema)** | One delivery or outcome event. Saving starts the postnatal schedule | later |

## 4. Referral and escalation (screens C3 to C5, D1 to D4)

State machine in `packages/shared/src/referral-state.ts`. The server is the only authority on state. The clock (T0) starts when the server accepts the referral.

| Route | Notes | Priority |
|---|---|---|
| `POST /referrals` **(schema)** | `{ id, idemKey, motherId, fromFacilityId, toFacilityId, reason, urgency, createdAt }`. There is **no payload in the request**: the server finds the mother's active pregnancy episode and assembles the encrypted payload from the record. Creates the escalation steps in the same transaction | demo |
| `GET /referrals` **(schema)** | List of `referralWire`: `state`, `level`, `cycle`, `nextDueAt`, `referenceCode`, `acknowledgedBy`, plus `motherName` and `motherAge` so the receiving desk can list it. **No clinical payload in the list.** Visible to roles at the sending or receiving facility only | demo |
| `GET /referrals/:id` **(schema)** | `referralDetailWire` = the list row plus `payload` (`referralPayloadWire`): mother name, code and age, gestational weeks, blood group, latest BP and Hb (structured, with status), open flags, the referring clinician's summary, who sent it and when. The server assembles it from the record when the referral is created and stores it encrypted. Returned only to the sending and receiving facility. **A receiving clinician cannot read the sender's mothers through `GET /mothers`, so the payload is how they get the handover (REF-10).** Writes an audit entry | demo |
| `POST /referrals/:id/acknowledge` **(schema)** | **Empty body**; the server takes the user from the token. First acknowledgement cancels pending steps; a repeat is a no-op. Also by SMS reply `ACK {code}` from a registered number | demo |
| `POST /referrals/:id/arrive` **(schema)** | Only from ACKNOWLEDGED | demo |
| `POST /referrals/:id/close` **(schema)** | `{ outcome: CLOSED / CLOSED_NOT_ARRIVED / CLOSED_UNACKNOWLEDGED, result?, note? }`. `outcome` picks the end state; `result` is required when `outcome` is `CLOSED`. The server records who and why | demo |
| `GET /referrals/stream` | Server-sent events, one `referralStreamEvent` (`contract.ts`) per change. The web polls `GET /referrals` every second until this exists | later |

Escalation: L1 at 0 s, then +15 s per level to L4, then the chain repeats every 2 minutes. Level 4 is a label only (decision O3): no ambulance integration in v1.

Alert content (push and SMS): `Urgent referral incoming. From {from_facility}.` plus `referenceCode`. No names, diagnosis or risk level.

## 5. No sync endpoints

The earlier `/sync/push`, `/sync/pull` and `/sync/status` are **removed**. Offline behaviour lives on the phone: an encrypted outbox, replayed through the routes above with idempotency keys. Unlock-while-offline (A2) is purely local. The only server-side effect is that a repeated write must be harmless.

## 6. Messages and SMS (screens E5, Admin Messages and Reminders)

| Route | Notes | Priority |
|---|---|---|
| `POST /sms/inbound` | Gateway webhook. `ACK {code}` accepted only from a number registered to a user at the receiving facility; `STOP` records a consent revocation; anything else is logged and ignored | demo |
| `GET/PUT /admin/templates`, `GET/PUT /admin/reminder-policy` | Templates (with the banned-content check) and reminder policy | later |

SMS and the family SMS code use the same provider interface (mock adapter for the demo), decision O5.

## 7. Admin console (page 3)

| Route | Notes | Priority |
|---|---|---|
| `GET /admin/dashboard` **(schema)** | Counts, `escalatingNow`, `facilityActivity`, `needsAttention`. **`unsentOfflineItems` is always `{ items: 0, devices: 0 }`**: the server cannot know about phone outboxes. No `range` or district parameter: the district is derived from the facility list (decision O6) | demo |
| `GET /admin/users` **(schema)**, `POST /admin/users` **(schema)** | List and invite. Users never pick their own role or facility. **v2.5:** the invite response also carries `temporaryPassphrase` (`XXXX-XXXX-XXXX`), shown to the administrator **once** to hand over; it is stored only as an argon2 hash and never logged or put in the audit. The user starts as `INVITED` | demo |
| `POST /admin/users/:id/reset` **(schema)** | **v2.5.** Forgotten passphrase. Empty body. Response `{ ok: true, temporaryPassphrase }`; the user goes back to `INVITED` and the old passphrase stops working. ADMIN at a facility the user belongs to; never on yourself (403). Audited (`admin.reset_passphrase`) | demo |
| `PUT /referrals/:id` **(schema)** | **v2.6.** Edit: `{ reason }`. The sending facility only, while the referral is open (not arrived, not closed or cancelled; 409 otherwise). Updates the referral and the encrypted payload the receiving clinician reads, and tells those already alerted ("updated", facility and code only). The new text is never written to the audit. Destination and urgency are not editable: cancel and send a new referral | demo |
| `POST /referrals/:id/cancel` **(schema)** | **v2.6.** Cancel: `{ reason? }` (kept on the referral, never in an SMS). The sending facility only; allowed in any state before `ARRIVED` (409 after). New terminal state **`CANCELLED`**. Pending escalation steps are cancelled, everyone already alerted gets "cancelled, no action needed" and consenting next of kin are told. Cancelling twice is a no-op. A referral still only in the sender's outbox is simply removed from the phone | demo |
| `POST /auth/passphrase` **(schema)** | **v2.5.** `{ currentPassphrase, newPassphrase }` (new at least 8 characters and different from the current). Wrong current passphrase is 401 and shares the sign-in lockout. On success the user becomes `ACTIVE`. This is the only call, besides `GET /me` and `POST /auth/logout`, that an `INVITED` user may make: **every other route returns 403 "Set your own passphrase first"** until they have. Audited (`auth.passphrase_changed`) | demo |
| `GET /admin/chains/:facilityId/:type` **(schema)**, `PUT /admin/chains/:facilityId/:type` **(schema)** | `chainWire`: levels `{ level, label, place, userIds, channels, offsetSeconds }`, `repeatEverySeconds`, flags. **`userIds` says whom the worker notifies**; a level without recipients alerts nobody. `type` is `URGENT / ROUTINE / MENTAL_HEALTH`; only `URGENT` is required for the demo | demo |
| `GET /admin/audit` **(schema)** | Append-only, hash-chained entries | demo |
| `POST /admin/demo/reset` **(schema)** | `{ ok: true }`. Demo environments only; `403` elsewhere | demo |
| `GET /admin/duplicates`, `GET /admin/hmis/exports`, ... | Duplicate queue, HMIS export | later |

## 8. Family access: the mother and her next of kin (Figma E1, F1 to F7)

All **(schema)**. Sign-in is a phone number and a 6-digit SMS code; there is no passphrase. The same number-to-person rule decides the role: the mother's own number signs in as `MOTHER`, a number she named as next of kin signs in as `KIN`.

| Route | Notes | Priority |
|---|---|---|
| `GET /family/demo-accounts` **(schema)** | Public, **demo environments only** (`FAMILY_DEMO_CODES=true`): `[{ phone, name, role, relation }]` for every mother and next of kin who can sign in, so reviewers tap a person. A real server returns `[]` | demo |
| `POST /family/request-code` **(schema)** | `{ phone }`. Always answers `{ ok: true }`, so callers cannot learn which numbers exist. Demo environments with no SMS gateway also return `demoCode`; a real server never does | demo |
| `POST /family/verify` **(schema)** | `{ phone, code }` returns `{ accessToken, role, viewerName }` | demo |
| `GET /family/me` **(schema)** | The viewer's own `familyViewWire`: for the mother, her pregnancy, next visit, ANC history in plain terms (`contacts`), referral with a server-written `plainReason` and stage `times`, `clinic`, `kinName`, `sharing`, and messages. For a next of kin, **only what the mother shared**: no history, no `plainReason`, no `times`, no `sharing`, and never a clinical reason | demo |
| `PUT /family/sharing` **(schema)** | The mother's five choices (referral made, facility, urgency, instructions, reminders). A next of kin gets `403` | demo |
| `POST /family/reports` **(schema)** | A daily check-in: recovery ticks, mood answers, optional note. Stored as **self-reported**, never as a clinician observation (MH-9, APP-7). `seekCareNow` is true when she reported a symptom, and the app tells her to go to the clinic without waiting for a reply (APP-4). The mood questions are placeholders until the validated instrument is confirmed (SRS C7, D3) | demo |
| `POST /family/help` **(schema)** | "Tell my next of kin I need help": alerts the clinic and, with SMS consent, her next of kin. Returns who was told | demo |

Always private, whatever she shares: diagnoses, test results, mood answers, address and ID.

## Decisions (answers to the open questions)

| # | Decision |
|---|---|
| O1 | No separate role: "Receiving clinician" is `CLINICAL` at the receiving facility |
| O2 | If `edd` is given the server keeps it; otherwise it computes LMP + 280 days |
| O3 | Level 4 is a label only; no ambulance integration in v1 |
| O4 | Mother and referral codes are per facility and server-assigned |
| O5 | Yes, the family SMS code uses the same SMS provider interface |
| O6 | District is derived from the facility list; there is no district table for the demo |

## Database changes this contract needs (backend migrations)

- `mother.code`, and a blood group field
- `referral.reason`
- flag `status` (open, acknowledged, resolved) and who acknowledged
- device `code`, `label` and `status` (when device approval is built)
- user `status` and `lastActiveAt`
- a chain per type, if `MENTAL_HEALTH` and `ROUTINE` chains are kept; the demo needs only `URGENT`

## Known mismatch in the live backend

`POST /referrals` currently takes `actorId` in the body and has no `reason`, and the controller trusts the body for identity. Per this contract it takes `motherId` and `reason`, derives the episode and payload, and gets the actor from the token.

## Change log

- v2.13: **a visit opens to everything measured.** `GET /family/me` `contacts[].details` lists, in plain words, what was measured (pressure, weight, blood count, sugar, urine protein, tetanus and malaria doses, baby's heartbeat, womb size). Never HIV or syphilis. The demo mother arrives with three visits.
- v2.12: **clinic texts in the mother's app.** `GET /family/me` `messages[].kind` can be `CLINIC`: what her nurse or doctor texted her (a message, a reminder, a text to everyone), newest first, mother only. Sign-in codes and unsent texts are left out.
- v2.11: **text every mother** (`GET /messages/audience`, `POST /messages/broadcast`). The clinical-word blocker moved to `packages/shared` so the screen warns as you type.
- v2.10: **edit a mother** (`GET /mothers/:id/profile`, `PUT /mothers/:id`) and **phones are saved one way** (`+256XXXXXXXXX`) on registration and edit, so sign-in, duplicate checks and texts compare the same string.
- v2.9: **community.** Mothers ask and reply under a handle; nurses and doctors answer with a badge the server decides; votes, search, in-app reply notices, reports, hiding and a nurse-hosted room. See `docs/community.md`.
- v2.8: **clinic texts and reminders.** `POST /mothers/:id/messages`, `GET /mothers/:id/recipients`. The worker sends visit reminders to the mother and consenting next of kin (`docs/sms.md`). Next-of-kin referral texts (referred, cancelled, arrived) now respect her sharing choice.
- v2.7: **records from another facility, with consent.** `motherSummaryWire` gains `consenters` (masked phone hints) and `access`. New routes `/mothers/:id/access/{request,grant,emergency}`, `GET /mothers/:id/shared`, `GET /records-access`, `GET /family/access`, `POST /family/access/:id/revoke`. New tables `access_challenge` and `record_access` (migration `record_access`). Updates CLAUDE.md rules 9 and 10.
- v2.6 (also): message log `status` gains `FAILED` (the gateway refused it after every try; `reason` says why). Real SMS through EgoSMS: see `docs/sms.md`.
- v2.6: **edit and cancel a referral.** New state `CANCELLED` (database enum migration `referral_cancelled`), `PUT /referrals/:id` and `POST /referrals/:id/cancel`. Server errors are `{ error: { code, message, issues? } }`; the web client now reads that shape (it showed "[object Object]").
- v2.5: **invite to first sign-in.** `POST /admin/users` returns a one-time `temporaryPassphrase`; `POST /admin/users/:id/reset` issues a new one; `POST /auth/passphrase` sets the user's own. `POST /auth/login` may return `mustChangePassphrase: true` (the user is `INVITED`); the server then refuses every route except `GET /me`, `POST /auth/passphrase` and `POST /auth/logout`. Login no longer flips a user to `ACTIVE`: only choosing a passphrase does. Replaces "no usable passphrase until the invite is accepted".
- v2.4 (web): demo-only `GET /family/demo-accounts` so reviewers can tap any demo mother or next of kin. Must stay off (`FAMILY_DEMO_CODES` unset) anywhere real data could exist: it lists names and phone numbers without sign-in.
- v2.4: mother identifiers and more ANC tests. Every mother gets a **Mama Care ID** (`careId`, `MC-XXXX-XXXX`, unique across facilities); registration takes optional `nationalId` and `ancCardNo`. New `POST /mothers/lookup` finds a mother at any facility by exact ID and returns a summary without sensitive results. Observations add `HIV`, `SYPHILIS`, `URINE_PROTEIN` (qualitative) and `BLOOD_GLUCOSE`, `IPTP_DOSE`, `TETANUS_DOSE`, `FETAL_HEART_RATE`, `FUNDAL_HEIGHT_CM`. `motherWire` adds `careId`, `nationalId`, `ancCardNo`, `latestResults` (optional in the schema until the web mock fills them; the server always sends them). The referral payload adds `results` and `mother.careId`. HIV and syphilis are sensitive (CLAUDE.md rule 9).

- v2.1: `GET /referrals` rows carry `motherName` and `motherAge`; `GET /referrals/:id` returns `referralDetailWire` with the clinical `payload` (`referralPayloadWire`). Blood requirement pre-alert (REF-4), interventions and medications are still to add.
- v2.3: **device approval removed** (no `/devices/me`, no `/admin/devices*`, no `session.device`, no `DEVICES_PENDING`). Access is controlled by users and roles per facility.
- v2.2: added the family side (`/family/*`) with schemas: SMS-code sign-in, the mother's plain-language view, next-of-kin view limited by her sharing choices, check-in reports and the help alert.
- v2: reshaped after the backend review. Login returns an access token. Acknowledge bodies are empty (the server knows who). ANC contacts send observations only and the server computes flags. Close takes `{ outcome, result?, note? }`. `motherWire` is database-shaped (structured observations, nullable columns, DB risk enum). Chain levels carry `userIds`. Added schemas for `GET /me`, logout, `GET /referrals/:id`, demo reset, the SSE event and the error body. Removed the sync routes, pagination, and offline notes; device approval downgraded to later; decisions O1 to O6 recorded; route paths now match the schemas.
- v1.2 and earlier: see git history.
