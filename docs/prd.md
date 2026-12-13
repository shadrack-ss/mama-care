# Mama Care — Product Requirements Document (PRD)

**Product:** Mama Care, maternal and newborn care coordination with emergency referral escalation
**Document:** PRD for the fully working prototype, ready for development
**Version:** 1.0, 12 Dec 2026
**Owners:** Product and web: shadrack-ss. Backend: ciscocherop. Clinical advisor: **to be named** (blocking, see §16)
**Setting:** Uganda, health centres II, III and IV, general hospitals and regional referral hospitals (RRH)
**Authoritative companions:** `docs/build-plan.pdf` (scope and pitch plan), `packages/shared/src/contract.ts` (the executable API contract), `docs/api-contract.md`, `docs/backend-handoff.md`, `docs/roadmap.md`, `CLAUDE.md` (non-negotiables)

> **How to read this document.** Every requirement has an ID, a priority and a status. Priorities: **P0** = on the demo path, never cut. **P1** = needed for a *fully working* prototype. **P2** = stretch, or after the first pilot conversation. Status reflects the code on `master` on the date above: **Built** (works on the deployed demo), **Partial** (works but incomplete, gap stated), **To build**.
> Clinical values in this document are **indicative and provisional**. They exist so developers can build configurable rules, not to be shipped as clinical content. Every clinical threshold, schedule, instrument and message needs sign-off from a named clinical advisor before it is shown to a real patient (§10).

---

## Table of contents

1. Executive summary
2. Problem and clinical rationale
3. Goals, non-goals and success measures
4. Users, roles and permissions
5. Care pathway and domain model
6. Product principles and invariants
7. Functional requirements (modules A to O)
8. State machines and timing rules
9. Data model and API surface
10. Clinical safety and governance
11. Non-functional requirements
12. Architecture, environments and deployment
13. Delivery plan
14. Test strategy and acceptance
15. Seed data and demo environment
16. Risks, assumptions and open decisions
17. Appendices

---

## 1. Executive summary

Mama Care is an offline-first progressive web app (PWA) with a NestJS and PostgreSQL backend. It helps health workers follow a mother through pregnancy, delivery and the postnatal period, flags risks without blocking clinicians, and makes sure an **emergency referral is never ignored**: the receiving facility is alerted, and if nobody acknowledges within seconds, the system escalates level by level until someone does.

The prototype demonstrates one complete story on synthetic data:

> A midwife at Kamwokya HC III records an ANC visit. The haemoglobin result is missing, so the system raises an *unresolved* flag. She refers the mother urgently, while offline. The referral waits on the phone, then syncs. Nakasero HC IV's desk is alerted; nobody answers, so the system escalates every 15 seconds. The receiving clinician acknowledges, the timer stops, the mother arrives, and the outcome is recorded. The next of kin gets a short SMS, and the district admin sees the time to acknowledge.

The prototype also includes the surrounding care functions needed to make that story credible: registration with consent, a mother list, ANC contacts with a rules-based risk engine, delivery and postnatal records, reminders, a mother and next-of-kin app, and an admin console.

**Current state (12 Dec 2026).** Web on Vercel, API on Render (Frankfurt), database on Neon (Frankfurt). Staff and family sign-in, the mothers list with search, ANC visits and flags, referral with escalation, an offline outbox, the family app, and the admin dashboard, users, escalation chain and audit log all run end to end against the real backend. **Not yet running:** the escalation worker on the hosted environment, real push and SMS delivery, reminders, several admin screens, mental health screening, the full referral handover and the postnatal and newborn module (details in §7).

---

## 2. Problem and clinical rationale

### 2.1 The problem
In Uganda, most maternal deaths are preventable and happen to mothers who did reach care. Referral from a lower-level facility to a facility that can manage obstetric emergencies is the critical link. The failures are rarely clinical knowledge. They are **communication and coordination failures**:

- The referring health worker phones the receiving facility. The phone is unanswered, the person who answers does not pass it on, or airtime has run out.
- The receiving facility is not ready: no theatre team, no blood, no bed, no doctor on call, because nobody was told in time.
- The mother arrives with no handover: no vitals, no results, no treatment given. Time is lost re-taking history.
- No one knows whether a referred mother ever arrived, so there is no loop to close and no learning.
- Missed ANC contacts and missing results (for example haemoglobin never measured) are never noticed.

### 2.2 The three delays model
Maternal mortality research frames deaths as delays: (1) deciding to seek care, (2) reaching a facility, (3) receiving adequate care once there. Mama Care targets the **third delay at the interface between facilities**, and gives the mother and her family a channel that addresses the first delay (danger-sign check-ins, a "get help now" action).

### 2.3 Why escalation, not just notification
A single alert is easy to miss in a busy ward. Clinical emergencies need **closed-loop communication**: the alert must be *acknowledged by a person*, and if it is not, it must widen to more people. The ladder is deliberately fast (15 seconds per level) because an eclamptic seizure, a postpartum haemorrhage or an obstructed labour does not wait.

### 2.4 Why "flags inform, clinicians decide"
Decision support in low-resource settings must not block care when the rules are wrong, the data is missing or the phone is offline. The risk engine therefore only **raises flags** and **never prevents** an action. A required result that is missing is its own flag (`UNRESOLVED`), never silence, because a missing result is itself a safety signal.

---

## 3. Goals, non-goals and success measures

### 3.1 Goals
1. **G1.** Demonstrate the full referral loop (flag, refer, sync, escalate, acknowledge, arrive, outcome) reliably, on real devices, on the deployed system, in under three minutes.
2. **G2.** Make a referral from a phone with no network safe: nothing is lost, the sender knows it has not been delivered, and it is sent as soon as the phone reconnects.
3. **G3.** Provide a credible end-to-end maternal care record for a facility: registration, ANC, risk, delivery, postnatal and newborn.
4. **G4.** Give the mother and her named next of kin an appropriate, consent-based view, and a way to ask for help.
5. **G5.** Give district and facility administrators control and visibility: users and roles, escalation chains, reminders, audit and indicators.
6. **G6.** Be built so the same design can carry real patient data after the legal and clinical review, without a rewrite.

### 3.2 Non-goals (this prototype)
- No real patient data. Synthetic only, until the Data Protection and Privacy Act review (D7) is complete.
- No replacement for paper registers or the national HMIS. The prototype exports in a HMIS-shaped format but does not integrate with DHIS2.
- No diagnosis, no treatment recommendations beyond configurable prompts, no prescribing.
- No ambulance dispatch integration, no payments, no inventory (blood bank, drugs), no lab integration.
- No native Android or iOS app. A PWA is the client.
- No voice calls. The level-4 "call" is a label for a manual action (decision O3).
- No Village Health Team (VHT) app in this release (listed as a later extension).

### 3.3 Success measures
| Measure | Target for the prototype | How measured |
|---|---|---|
| Time from referral accepted by server to first acknowledgement (demo) | Median under 60 s; the ladder is fully visible | Admin dashboard, audit log |
| Referrals acknowledged under 60 s | At least 80% in the demo dataset | Dashboard tile |
| Demo path completion on a deployed URL, two phones | 5 of 5 consecutive runs without intervention | Rehearsal checklist (§14.4) |
| Offline referral replay | 100% delivered once, 0 duplicates, across 20 offline/online cycles | Idempotency test |
| Escalation correctness | Fake-clock integration test passes for L1 to L4 and repeat cycles; worker restart mid-ladder loses nothing | CI |
| Contract conformance | Every route's real response passes `assertContract`; web mock passes the same schemas | CI |
| Usability | A nurse new to the app completes register, ANC and refer in under 6 minutes with no help | Moderated test, 5 users |
| Accessibility | WCAG 2.1 AA for staff screens on the demo path | Audit |
| Safety | Zero unmitigated "critical" hazards in the hazard log (§10.4) | Clinical safety review |

---

## 4. Users, roles and permissions

### 4.1 Personas
| Persona | Role in the system | Setting and needs |
|---|---|---|
| **Prossy, midwife / nurse** at Kamwokya HC III | `NURSING` (sender) | Busy ANC clinic, low-end Android phone, patchy data. Needs fast registration and ANC entry, clear flags, a one-tap urgent referral that works offline. |
| **Dr. Okello, receiving clinician** at Nakasero HC IV | `CLINICAL` (receiving desk) | On call, many tasks. Needs a loud, unmissable alert with a short handover, a single acknowledge action, and to know when the mother is arriving. |
| **Facility in-charge** | `CLINICAL` or `ADMIN` | Accountable for the facility. Needs to be in the chain at level 3, see unresolved flags, and manage staff. |
| **District focal person / administrator** | `ADMIN` | Oversees several facilities. Needs the dashboard, escalation chains, audit and export. |
| **Mother** | Family role `MOTHER` | May have a basic phone, may share it. Needs reminders, her visit history, the plan, a way to report danger signs, privacy control. |
| **Next of kin (husband, relative)** | Family role `KIN` | Needs to know when and where to take her, nothing clinical. |
| **System support** | Not a product role in this release | Demo reset and seed run through the admin demo endpoint. |

### 4.2 Role model
Roles are **assigned by an administrator per facility**. A user can hold different roles at different facilities. The server re-reads roles on every request. The phone never chooses a role, and the UI only displays what the server returns.

| Capability | NURSING | CLINICAL | ADMIN | MOTHER | KIN |
|---|---|---|---|---|---|
| Sign in with staff ID and passphrase | Yes | Yes | Yes | No (phone + SMS code) | No (phone + SMS code) |
| View mothers of own facility | Yes | Yes | Aggregates only | Self only | Shared items only |
| Register a mother | Yes | Yes | No | No | No |
| Record ANC, delivery, postnatal | Yes | Yes | No | Daily check-in only | No |
| Create a referral | Yes | Yes | No | "Get help now" only | "Get help now" via mother |
| Acknowledge incoming referral | If in the chain | Yes | No | No | No |
| Record arrival and outcome | Receiving facility | Yes | No | No | No |
| Acknowledge a risk flag | Yes | Yes | No | No | No |
| Look up a mother by Mama Care ID across facilities | Yes (audited) | Yes (audited) | No | No | No |
| Manage users and roles | No | No | Yes | No | No |
| Edit escalation chains and reminder policy | No | No | Yes | No | No |
| View audit log | No | Facility, own scope | Yes | No | No |
| Export HMIS summary | No | No | Yes | No | No |
| Demo reset | No | No | Yes (demo envs only) | No | No |

**Rule:** a permission denied on the server must return `403` with the standard error body. A hidden button is not a control.

---

## 5. Care pathway and domain model

### 5.1 The pathway the product supports
```
Registration → ANC contacts (up to 8) → risk flagging and results
      │                                      │
      │                                      └→ Referral (urgent / emergency / routine)
      │                                           → Escalation ladder → Acknowledge → Arrival → Outcome
      ↓
Delivery record → Newborn record → Postnatal contacts (mother and baby) → Discharge / closure
      ↑
Reminders and check-ins to mother and next of kin throughout
```

### 5.2 Entities (concepts)
| Entity | Meaning |
|---|---|
| **Facility** | A health unit with a level (HC II, III, IV, general hospital, RRH) and a MoH facility code. |
| **User** | A staff member with a staff ID, a phone, a passphrase hash and facility roles. |
| **Mother** | A person registered at a facility, with a per-facility code (`M-0001`) and a cross-facility **Mama Care ID** (`MC-XXXX-XXXX`). Optional national ID (NIN) and ANC card number. |
| **Pregnancy episode** | One pregnancy: LMP, EDD, gravida, para, booking date. A mother can have several over time. |
| **Contact** | A scheduled or completed ANC or postnatal visit. |
| **Observation** | A coded measurement with a result status: BP (systolic, diastolic), Hb, weight, and the v2.4 tests (HIV, syphilis, urine protein, blood glucose, IPTp and tetanus doses, fetal heart rate, fundal height). |
| **Risk flag** | A rule result attached to an episode: `ELEVATED`, `HIGH`, `FINDING` or `UNRESOLVED`, with the rule text that produced it. |
| **Referral** | A request to transfer care between facilities, with an encrypted payload snapshot, a chain snapshot and escalation steps. |
| **Escalation step** | A scheduled, database-held alert for one level and cycle of one referral. |
| **Notification** | A push, SMS or in-app message with its delivery state. |
| **Consent** | A granted or withheld permission per purpose, per person (for example SMS to next of kin). |
| **Next of kin** | Exactly two per mother at registration, each with relationship, phone and language. |
| **Audit entry** | An append-only, hash-chained record of who saw or changed what. |
| **Family session** | A short-lived sign-in by phone and SMS code for the mother or a next of kin. |

### 5.3 Glossary
ANC antenatal care. EDD expected date of delivery. LMP last menstrual period. G/P gravida and para. Hb haemoglobin. PPH postpartum haemorrhage. APH antepartum haemorrhage. PNC postnatal care. HC II/III/IV health centre levels. RRH regional referral hospital. HMIS Health Management Information System. DHO District Health Office. VHT Village Health Team. PMTCT prevention of mother-to-child transmission. KMC kangaroo mother care. EPDS Edinburgh Postnatal Depression Scale. DPPA Data Protection and Privacy Act, 2019 (Uganda).

---

## 6. Product principles and invariants

These come from `CLAUDE.md` and clinical safety practice. They are **not negotiable**; a change to any of them is a product decision, not a code decision.

1. **Synthetic data only** until D7 legal review. No real patient data in code, seeds, fixtures or screenshots.
2. **Roles are enforced on the server** on every request.
3. **Push and SMS carry no patient detail.** Facility name and a short reference code only. Never a name, village, diagnosis or result.
4. **The referral engine is domain-agnostic** (`packages/shared`, `apps/api/src/referral`): no obstetric fields in it. Maternal content lives in the payload.
5. **Flags inform, clinicians decide.** The risk engine only returns flags. A missing required result is a flag, not silence.
6. **Escalation state lives in the database.** Timers come from the server. The clock is injectable for tests.
7. **Clinical thresholds are provisional** and are shown as such until signed off.
8. **Secrets come from environment variables**, never the repo.
9. **The contract is executable.** `contract.ts` is the single source of truth. A route's real response must pass `assertContract` in a test; the web mock passes the same schemas.
10. **The backend is online-only.** There are no sync endpoints. Offline behaviour lives on the phone: an encrypted outbox replayed through the normal routes with idempotency keys.
11. **Never lose a clinical write.** Everything entered offline is stored encrypted on the device until the server confirms it.
12. **Honest state.** A referral that has not reached the server must say "Not yet sent", never "Sent".
13. **Least information.** Each role sees the minimum needed. The next of kin sees only what the mother has chosen to share, and never diagnoses, results or mental health answers.

---

## 7. Functional requirements

Format: **ID — requirement.** Priority · Status. *Acceptance:* testable criteria.

### Module A — Access and identity (AUTH)

| ID | Requirement | Pri | Status |
|---|---|---|---|
| AUTH-1 | Staff sign in with staff ID **or** phone number plus a passphrase (minimum 8 characters). Passphrases are stored as argon2 hashes. | P0 | Built |
| AUTH-2 | After 5 failed attempts the account locks for a configurable period; the response does not reveal whether the ID exists. | P0 | Built |
| AUTH-3 | The server issues a signed access token (HS256, 12 h by default). The token identifies the user; the facility and role are read from the database on every request. | P0 | Built |
| AUTH-4 | Where a user has roles at several facilities, a **Choose facility** screen follows sign-in. The facility can be switched later; switching clears the current screen. | P0 | Built |
| AUTH-5 | **Idle lock** after 5 minutes: the in-memory data key is cleared and an Unlock screen asks for the passphrase. Unsent data stays encrypted on the device. | P0 | Built |
| AUTH-6 | **Offline unlock:** a provisioned phone can unlock without a connection using the cached session and the passphrase. | P0 | Built |
| AUTH-7 | **Stay signed in across a refresh** for that browser tab only; Sign out and tab close clear it. Deployments can disable this (`VITE_REMEMBER_TAB=false`) to keep the key in memory only. | P1 | Built |
| AUTH-8 | **Sign out** is available on every staff screen: phone header, laptop sidebar, Settings, admin sidebar. It drops the token and tells the server. | P0 | Built |
| AUTH-9 | **Session expiry:** on a 401 the app shows a "Session expired" screen (Figma E7), keeps unsent data, and returns to sign-in without data loss. | P1 | To build |
| AUTH-10 | **Refresh token as an httpOnly cookie** with rotation, replacing a long-lived access token in browser storage. | P1 | To build |
| AUTH-11 | **Passphrase reset** by an administrator (one-time temporary passphrase, forced change on first sign-in). | P1 | Built (contract v2.5) |
| AUTH-12 | **Invite flow:** an invited user signs in the first time with a one-time temporary passphrase and must set their own; status moves from Invited to Active. Enforced on the server. | P1 | Built (contract v2.5). No SMS yet: the administrator hands the passphrase over in person or by phone |
| AUTH-13 | The sign-in screen offers one-tap demo accounts only when `VITE_DEMO_LOGIN` is on (default on for demo, removed with `VITE_DEMO_LOGIN=false`). | P0 | Built |
| AUTH-14 | Family sign-in: phone number plus 6-digit SMS code; codes are keyed-hashed, expire in 10 minutes, allow 5 tries and one use; a new code for the same number is rate limited. An unknown number gets the same answer and no code. | P0 | Built |
| AUTH-15 | A family token is refused by every staff route and a staff token by every family route. | P0 | Built |
| AUTH-16 | The **demo-accounts list** (`GET /family/demo-accounts`) exists only when `FAMILY_DEMO_CODES=true`; a real server returns an empty list and never returns the SMS code. | P0 | Built |

*Acceptance (sample):* AUTH-2 — five wrong passphrases return `401`, the sixth returns the lock message even with the right passphrase. AUTH-15 — a mother token calling `GET /mothers` returns `403`.

### Module B — Facilities, users and roles (ADM-USR)

| ID | Requirement | Pri | Status |
|---|---|---|---|
| USR-1 | Administrator lists users with role, facility, status (Active, Invited, Disabled) and last-active time. | P0 | Built (list, role, status) |
| USR-2 | Administrator invites a user: name, phone, facility, role. | P0 | Built |
| USR-3 | Administrator edits a user's role, facility or phone, and **disables** or re-enables a user. A disabled user is signed out on the next request. **Reset passphrase is built (v2.5).** | P1 | Partial (reset built; edit and disable to build) |
| USR-4 | Users can have several facility memberships with different roles. | P0 | Built |
| USR-5 | Administrator manages **facilities**: name, MoH code, level, district, phone, on-duty contact. | P1 | To build |
| USR-6 | Role changes and disables write an audit entry. | P0 | Partial |
| USR-7 | Users never choose their own role or facility from the phone. | P0 | Built |

### Module C — Mother registration and identity (REG)

| ID | Requirement | Pri | Status |
|---|---|---|---|
| REG-1 | **Three-step registration** (Figma B1 to B4): identity, pregnancy, next of kin and consent. Drafts are saved encrypted on the phone and survive a reload. | P0 | Built |
| REG-2 | Capture: name, date of birth or estimated age, village, phone (optional), LMP (EDD computed by the server), gravida, para, previous complications, blood group (optional). | P0 | Built (core fields); previous complications to extend |
| REG-3 | **Under-18 rule:** a guardian name and phone are required, and the mother is flagged as a young mother. | P0 | Built |
| REG-4 | **Exactly two next of kin**, each with relationship, phone and language (English, Luganda, other). | P0 | Built |
| REG-5 | **Consent per purpose**, per person: SMS to the mother, SMS to each next of kin, data sharing across facilities. Withheld consent suppresses messages and shows `SUPPRESSED` in the message log. | P0 | Built |
| REG-6 | Per-facility mother code (`M-0001`), EDD from LMP, and an **ANC schedule** created at registration. | P0 | Built |
| REG-7 | **Mama Care ID** (`MC-XXXX-XXXX`) unique across facilities, generated by the server; existing rows are backfilled by migration. | P1 | Built (backend); not yet shown on the web profile |
| REG-8 | Optional **national ID (NIN)** and **ANC card number**; both indexed for lookup. | P1 | Built (backend); to expose in the web form |
| REG-9 | **Lookup across facilities** (`POST /mothers/lookup`): an exact Mama Care ID or national ID returns a summary **without** HIV or syphilis results, with an audit entry. Used when a mother attends a new facility. Then **consent-based access** to her full history: a one-time code to her phone, or to a next of kin only when she cannot answer (reason required, 14 days), or audited emergency access (24 hours, the in-charge alerted). Read-only, time-limited, every view logged; HIV and syphilis only with her own specific consent; she sees and ends access from her app. | P1 | Built (contract v2.7): API, nurse and clinician screens, mother's revoke card |
| REG-10 | **Duplicate check** before saving: normalised name, village, date of birth or estimated age, phone. A likely match is shown with a clear "open existing" option; the clinician decides. | P1 | Partial (web screen and contract exist; server implementation to build) |
| REG-11 | **Merge duplicates** (admin queue): reviewer picks the surviving record; history is merged, the other record is archived, the action is audited. | P2 | To build |
| REG-12 | Registration works offline and replays through the outbox with an idempotency key. | P0 | Built |
| REG-13 | Edit demographics after registration (phone change, village, next of kin) with audit. Phones are saved as +256XXXXXXXXX. | P1 | Built (contract v2.10: her own facility only; audit lists field names, never values) |
| REG-14 | Postnatal and later episodes reuse the same mother record. A new pregnancy creates a new episode. | P1 | Partial |

*Acceptance:* REG-3 — a mother with DOB giving age 16 cannot be saved without a guardian name and phone. REG-5 — a next of kin without SMS consent produces a `SUPPRESSED` message-log row and no SMS. REG-9 — a lookup of a Mama Care ID from another facility returns the summary, writes an audit entry, and never includes sensitive test results.

### Module D — Antenatal care (ANC)

| ID | Requirement | Pri | Status |
|---|---|---|---|
| ANC-1 | **Contact schedule:** the WHO eight-contact model at weeks 12, 20, 26, 30, 34, 36, 38 and 40 (`ANC_WEEKS`), generated at registration from the EDD; weeks are configuration and **provisional until the Ministry of Health schedule is obtained and signed off**. Each contact has a due date and a status: Scheduled, Due this week, Overdue, Completed, Missed. | P0 | Built (schedule; weeks provisional) |
| ANC-2 | **Record a visit:** BP (systolic, diastolic), weight, Hb, with a result status per observation: `RECORDED`, `PENDING`, `NOT_PERFORMED`. The request carries **observations only**; flags are never sent by the client. | P0 | Built |
| ANC-3 | The server re-runs the shared risk rules on every visit and reconciles flags. The phone also runs them for immediate feedback; the server is the authority. | P0 | Built |
| ANC-4 | **Hb "not performed" or "pending"** keeps an `UNRESOLVED` flag open until a result is recorded or the flag is acknowledged with a reason. | P0 | Built |
| ANC-5 | **Late observation:** a result arriving after the visit (for example a lab Hb) is recorded against the same contact and resolves the flag. | P0 | Built |
| ANC-6 | **Additional ANC tests (contract v2.4):** HIV, syphilis, urine protein, blood glucose, IPTp-SP doses, tetanus-diphtheria doses, fetal heart rate, fundal height, with qualitative or numeric results. | P1 | Built (backend and contract); web entry forms to build |
| ANC-7 | **Danger-sign checklist** at every contact (§17.3): any "yes" raises a flag and prompts the referral decision. | P1 | To build |
| ANC-8 | **Gestational age** displayed from LMP or ultrasound date; EDD correction with reason. | P1 | Partial |
| ANC-9 | **Birth plan:** intended place of delivery, transport plan, companion, blood donor, savings; shown to the mother and on referral. | P2 | To build |
| ANC-10 | **Missed contact tracking:** a contact overdue by a configurable number of days appears in the Overdue list and triggers a reminder (Module H). | P0 | Built (overdue list); reminder to build |
| ANC-11 | **Preventive care capture:** iron/folate, IPTp-SP, tetanus-diphtheria, deworming, ITN given, with counselling topics. | P2 | To build |
| ANC-12 | **Timeline per mother:** referrals, flags, reminders, deliveries in time order. | P0 | Built |
| ANC-13 | Visits and results entered offline replay through the outbox with idempotency. | P0 | Built |

*Acceptance:* ANC-4 — recording a visit with Hb `NOT_PERFORMED` after week 14 leaves exactly one open `UNRESOLVED` flag that survives sync and reload; recording the Hb later closes it and the timeline shows both events.

### Module E — Risk engine and flags (RISK)

The engine lives in `packages/shared/src/risk` and runs identically on the phone and the server. It returns flags and nothing else.

| ID | Requirement | Pri | Status |
|---|---|---|---|
| RISK-1 | Rules are **data, not code**: a rule set with a version and thresholds (`DEFAULT_RULE_SET`), loaded from configuration so a clinical advisor can change values without a code change. | P1 | Partial (rule set object exists; admin editing to build) |
| RISK-2 | Flag kinds: `ELEVATED`, `HIGH`, `FINDING`, `UNRESOLVED`. Every flag carries the **plain-language rule text** that produced it. | P0 | Built |
| RISK-3 | **Provisional starter rules** (§17.2): BP elevated at 140/90 and high at 160/110; Hb elevated below 11 g/dL and high below 7 g/dL; maternal age under 18 or 35 and over; high parity from 5; required Hb from week 14. | P0 | Built (labelled provisional) |
| RISK-4 | A flag never blocks a screen, a save or a referral. | P0 | Built |
| RISK-5 | A **missing required investigation** is its own `UNRESOLVED` flag. | P0 | Built |
| RISK-6 | **Acknowledge a flag** with the user and time recorded; the flag stays visible until the underlying cause is resolved. | P0 | Built |
| RISK-7 | **Flag detail screen** (Figma C2): rule text, supporting values, acknowledge, record the missing result, start a referral. | P0 | Built (Figma fidelity pass to finish) |
| RISK-8 | **Candidate rules for the v2.4 tests**, after clinical sign-off: positive syphilis; positive HIV (care linkage, not an emergency flag); urine protein with raised BP (possible pre-eclampsia); raised blood glucose; fetal heart rate outside the expected range; fundal height discordance. | P1 | To build (blocked on clinical sign-off) |
| RISK-9 | **Rule-set version** is recorded on every flag and every referral payload so a later audit can reproduce the decision. | P1 | To build |
| RISK-10 | Home and list screens show counts (Due, Overdue, Flagged, Unsent) from the server. | P0 | Built |

*Acceptance:* RISK-4 — a clinician can save an ANC visit and send a referral with every flag still open.

### Module F — Referral and escalation (REF)

This is the core. The engine is domain-agnostic; maternal content travels in the payload.

| ID | Requirement | Pri | Status |
|---|---|---|---|
| REF-1 | **Create a referral:** mother, from facility (auto), to facility, urgency (`ROUTINE`, `URGENT`, `EMERGENCY`), reason. The request has no payload; the server builds it from the record. | P0 | Built |
| REF-2 | **Payload (handover)** assembled server-side and **encrypted at rest**: demographics, gestational age, EDD, G/P, latest vitals, open flags with rule text, latest results, blood group, key history, medications given, reason, referring clinician and contact. The sender sees a **payload preview** before sending. | P0 | Partial (core fields; fuller clinical handover below) |
| REF-3 | **Structured reason list** (§17.4) plus free text; reasons are configurable. | P1 | Partial |
| REF-4 | **Pre-referral treatment** captured: treatment given before transfer (for example magnesium sulphate, antihypertensive, IV fluids, oxytocin), time, dose, by whom. | P1 | To build |
| REF-5 | **Transport and escort:** mode (ambulance, boda-boda, private, on foot), estimated departure and arrival, accompanied by a health worker (yes/no, who). | P1 | To build |
| REF-6 | **Chain snapshot:** the escalation chain in force is copied onto the referral at creation, so later edits affect only new referrals. | P0 | Built |
| REF-7 | **Escalation steps** are written in the same transaction as the referral. | P0 | Built |
| REF-8 | **Ladder:** L1 at 0 s (receiving desk), L2 at +15 s (next contacts), L3 at +30 s (in-charge), L4 at +45 s (fallback), then the whole chain repeats every 2 minutes until acknowledged. Offsets and recipients are configurable per facility and referral type. | P0 | Built (logic); hosted worker to run |
| REF-9 | **Worker:** polls every second; claims due steps with `FOR UPDATE SKIP LOCKED`; survives a restart (all overdue steps fire at once, in level order); compares times in UTC. Runs inside the API process when `RUN_WORKER=true` (one always-on service), or as the separate `worker.ts` process; both can run together safely. | P0 | Built; **runs on the hosted API once `RUN_WORKER=true` is set** |
| REF-10 | **Notify each level's recipients** by push and SMS in parallel. Bodies carry facility name and reference code only. Level 4 "call" is a label. | P0 | Partial (notification rows written by a mock provider; real push and SMS to build) |
| REF-11 | **Receiving desk list** with live timers: referral code, urgency, from facility, level, time to next level. Timers come from the server. | P0 | Built (polling every second) |
| REF-12 | **Server-sent events:** `GET /referrals/stream` pushes one event per change; the web client follows it (fetch streaming with the Authorization header) and falls back to polling. | P1 | Backend built; web client to build |
| REF-13 | **Acknowledge** is one transaction that moves the referral to `ACKNOWLEDGED`, stops the timer and records who and when. A second acknowledge is a no-op. Allowed for a `CLINICAL` user at the receiving facility or anyone named in the chain. | P0 | Built |
| REF-14 | **Referral detail** (Figma D3): payload, flags, history, acknowledge. Opening the payload is audited. | P0 | Built |
| REF-15 | **Arrival** recorded by the receiving facility (time, who). **Outcome and close** with `CLOSED` (result required), `CLOSED_NOT_ARRIVED` or `CLOSED_UNACKNOWLEDGED` (stopped by an admin or after a policy limit). | P0 | Built |
| REF-16 | **Sender view (tracker):** the sender sees Not yet sent, Sent, Delivered, Escalating, Acknowledged by whom and when, Arrived, Closed. | P0 | Built |
| REF-17 | **Offline referral:** saved to the encrypted outbox with a client UUID and idempotency key; the screen says "Not yet sent. Nobody has been alerted. Phone the facility." and prompts a call; replays in order on reconnect; the server ignores repeats. | P0 | Built |
| REF-18 | **Inbound SMS acknowledgement** (`ACK {code}`): a recipient without data can acknowledge by SMS; the gateway webhook is authenticated and the sender number is matched to a chain member. | P1 | To build |
| REF-19 | **Back-referral and feedback:** on closing, the receiving facility sends a short outcome note to the referring facility (diagnosis category, outcome, follow-up needed). Shown on the mother's timeline. | P1 | To build |
| REF-20 | **Referral types and chains:** `URGENT`, `ROUTINE`, `MENTAL_HEALTH`, each with its own chain and repeat interval. | P1 | Partial (chain types exist; mental-health flow to build) |
| REF-21 | **Re-route:** a sender or admin can redirect an unacknowledged referral to another facility; the chain and ladder restart and the audit shows both. | P2 | To build |
| REF-22 | **Cancel/withdraw** a referral with a reason (for example mother improved or declined); recipients are told to stand down. Also **edit the reason** while open. A referral still in the phone's outbox can be edited (destination, urgency, reason) or removed. | P1 | Built (contract v2.6) |
| REF-23 | **Escalation policy for unacknowledged referrals:** after a configurable number of cycles the referral is flagged for the district focal person and the sender is prompted to phone and consider alternatives. | P1 | To build |
| REF-24 | The referral engine and its shared module contain **no obstetric fields**. | P0 | Built |

*Acceptance (core):*
- REF-8/9 — With a fake clock, a referral created at T0 fires L1 at T0, L2 at +15 s, L3 at +30 s, L4 at +45 s, then repeats at +120 s; a worker restart at +20 s fires every overdue step once, in level order.
- REF-13 — Acknowledging at +40 s cancels all unfired steps; a second acknowledge returns the same result and writes no second audit entry.
- REF-17 — Create offline, reload the app, go online: exactly one referral exists on the server, the sender sees it Sent, and the receiving desk sees L1 within 5 s of reconnect.

### Module G — Notifications (NOT)

| ID | Requirement | Pri | Status |
|---|---|---|---|
| NOT-1 | **Channels:** Web Push, SMS, in-app alert bar. A provider interface with a mock adapter (writes `notification` rows and the message log) and a real SMS adapter. | P0 | Partial (SMS real through EgoSMS, see `docs/sms.md`; push still mock) |
| NOT-2 | **Web Push (VAPID):** subscription stored per user and device; the lock-screen text is `"{Urgency} referral {CODE} from {Facility}"` and nothing else. | P1 | To build (in-app alert and local notification exist as the fallback) |
| NOT-3 | **SMS adapter:** EgoSMS (Pahappa Comms), the gateway the shop POS already uses. Queued after commit, sent by the worker, retried with backoff, demo allow-list. Delivery receipts update the notification state. | P1 | Built (send, retry, allow-list); delivery receipts to build |
| NOT-4 | **In-app alert:** when a referral arrives or its level rises, an alert bar and a browser notification appear with no-detail text. | P0 | Built |
| NOT-5 | **No patient detail in any push or SMS**; an automated test asserts the templates contain no name, village, phone or result. | P0 | Partial (templates compliant; the automated assertion to add) |
| NOT-6 | **Delivery states:** `QUEUED`, `SENT`, `DELIVERED`, `FAILED`, `SUPPRESSED` (no consent or no phone, with the reason). The message log shows these per mother. | P0 | Built (mock) |
| NOT-7 | **Idempotent sends:** a key per step, recipient and channel prevents duplicates after a worker restart. | P0 | Built |
| NOT-8 | **Quiet hours:** non-urgent reminders respect quiet hours; referral alerts never do. | P1 | Built for reminders (no texts between 20:00 and 07:00 Kampala); referral alerts ignore it |
| NOT-12 | **Clinic texts:** a nurse or doctor can text the mother or one of her next of kin from her record: approved wordings (visit reminder, come to the clinic, call the clinic) or a short note of at most 140 characters. Medical words are refused. Only someone who agreed to SMS can be chosen; at most 10 a day per mother; audited without the text. | P1 | Built (contract v2.8) |
| NOT-13 | **Next-of-kin updates:** consenting next of kin are told when she is referred, when it is cancelled and when she arrives (facility and code only), but only while she shares referral updates (her app: Stop sharing). | P1 | Built |
| NOT-14 | **Text all mothers:** one tap sends one short message (nurse's own words, or an idea to start from) to every mother at the facility who has a phone and agreed to texts. Shows the count first, previews the exact text, asks to confirm, blocks medical words while typing, limits to three a day per facility, audits the count only. | P1 | Built (contract v2.11) |
| NOT-9 | **Templates** (§17.5) in English and Luganda with variables; edited by an administrator; changes are versioned. | P1 | To build |
| NOT-10 | **Failure handling:** a failed SMS retries with backoff and surfaces on the admin dashboard; a failed push falls back to SMS. | P1 | To build |
| NOT-11 | **iOS note:** web push on iOS works only after "Add to Home Screen"; the install prompt explains this. | P1 | To build |

### Module H — Reminders (REM)

| ID | Requirement | Pri | Status |
|---|---|---|---|
| REM-1 | **Scheduler** (worker job) creates reminders for upcoming ANC and postnatal contacts and missed contacts: the day before or two days before, the morning of the visit (mother only), and after a missed visit within a week. Once per visit and person. | P1 | Built (contract v2.8; on by default outside demo environments, `REMINDERS_ENABLED=true` in a demo) |
| REM-2 | Recipients: the **mother** and **next of kin who consented** and whom she lets hear reminders (her sharing choice); postnatal reminders also need her follow-up consent. Someone who did not agree is never texted. | P1 | Built |
| REM-3 | **Policy** (admin): lead times (for example 2 days and 2 hours before), missed-contact follow-up (+1 day, +3 days), languages, quiet hours. | P1 | Partial (fixed rules in code: 1 to 2 days before, the morning, missed within 7 days, no texts 20:00 to 07:00 Kampala; admin screen to build) |
| REM-4 | Reminder text is short, kind, without clinical detail (§17.5). | P1 | Built (English; Luganda to translate and verify) |
| REM-5 | **Staff follow-up list** (the "Follow-up inbox"): missed contacts and unreached mothers, with a one-tap call and a way to log the outcome. | P1 | Partial (inbox screen exists on local data) |
| REM-6 | A mother can **reply** to a reminder (for example "1 = I will come, 2 = I cannot"); replies update the contact status. | P2 | To build |

### Module I — Delivery, postnatal and newborn (DEL, PNC, NB)

| ID | Requirement | Pri | Status |
|---|---|---|---|
| DEL-1 | **Delivery record** (Figma E4): date and time, place (facility or other), mode (SVD, assisted, caesarean), attendant, complications (PPH, eclampsia, tear, retained placenta), outcome for mother. | P0 | Built (core); complications to extend |
| DEL-2 | Recording a delivery creates the **postnatal schedule**. | P0 | Built |
| NB-1 | **Newborn record(s)** (including twins): sex, birth weight, Apgar (1 and 5 min), resuscitation, outcome (live, stillbirth, early neonatal death), gestational outcome (term, preterm, low birth weight). | P1 | To build |
| NB-2 | **Immediate newborn care checklist** (indicative): skin-to-skin, breastfeeding within an hour, cord care, BCG and OPV0 given, vitamin K, eye care, KMC for low birth weight. Each item is a recorded action, not a prompt that blocks. | P1 | To build |
| PNC-1 | **Postnatal contacts** for mother and baby. The code today schedules **day 3, day 7 and day 42** (`PNC_DAYS`, provisional); the recommended pattern adds a **24-hour** contact and a **day 7 to 14** window. Configurable and subject to clinical sign-off. | P1 | Partial (day 3/7/42 scheduled; recording and the 24 h contact to build) |
| PNC-2 | **Postnatal checklist:** bleeding, BP, temperature, wound, uterine involution, breastfeeding, danger signs, family planning counselling, mood. | P1 | Partial (the Postnatal feedback screen exists on local state) |
| PNC-3 | **Newborn danger signs:** poor feeding, fast breathing, fever or hypothermia, jaundice, cord infection, convulsions; any "yes" raises a flag and a referral prompt. | P1 | To build |
| PNC-4 | **Maternal and newborn death recording** with cause category, place and time; restricted visibility and mandatory audit. Triggers the **MPDSR** notification step (manual in the prototype). | P2 | To build |
| PNC-5 | **Family planning method** recorded or declined. | P2 | To build |

### Module J — Mental health screening (MH)

Maternal mental health is part of a complete pathway. The prototype includes a screening workflow but **no clinical content ships without a validated instrument and sign-off** (open item, §16).

| ID | Requirement | Pri | Status |
|---|---|---|---|
| MH-1 | Screening at defined contacts (antenatal and postnatal) with a **validated instrument** chosen with the clinical advisor (candidates: EPDS, PHQ-9; local validation and language versions to confirm). | P1 | To build (blocked on instrument choice) |
| MH-2 | Answers are stored with higher restriction: **never visible to next of kin**, not in referral previews unless the clinician includes them. | P1 | To build |
| MH-3 | A score at or above the configured threshold, or any positive on the self-harm item, produces a **high-priority flag** and a prompt to use the `MENTAL_HEALTH` chain. | P1 | To build |
| MH-4 | The mental-health chain has its own recipients and repeat interval (a different pace from obstetric emergencies). | P1 | Partial (chain type exists) |
| MH-5 | A safe wording and an on-screen reminder that the tool supports, and does not replace, clinical assessment. Contact details for local support are configurable. | P1 | To build |

### Module K — Mother and family app (FAM)

| ID | Requirement | Pri | Status |
|---|---|---|---|
| FAM-1 | **Sign-in** by phone and SMS code (Figma E1); one-tap demo accounts in demo environments; a searchable list of the 107 demo accounts. | P0 | Built |
| FAM-2 | **Mother home** (F1): week of pregnancy, EDD, next visit, referral status when active. | P0 | Built |
| FAM-3 | **My visits** (F2) and **Messages** (F3): visit history in plain words; the SMS and push messages sent to her. | P0 | Built |
| FAM-4 | **My referral** (F4): where to go, why in plain language, status, the facility phone. | P0 | Built |
| FAM-5 | **Get help now** (F5): one action that alerts the facility and, with consent, her next of kin; confirmation lists who was told. Idempotent. | P0 | Built |
| FAM-6 | **Daily check-in** (F6): danger-sign questions (§17.3). A "yes" creates a report visible to staff and prompts the mother to seek care. | P1 | Built (report); staff-side triage view to build |
| FAM-7 | **Privacy and sharing** (F7): the mother toggles what the next of kin sees (referral, facility, urgency, instructions, reminders). Diagnoses, results and mood answers are never shareable. | P0 | Built |
| FAM-8 | **Next-of-kin view:** only what she shares; never history, results, reason or settings. | P0 | Built |
| FAM-9 | **Language:** English and Luganda; Luganda text needs native review before use. | P1 | To build |
| FAM-10 | **Low-literacy mode:** large icons, short sentences, optional read-aloud (post-prototype). | P2 | To build |
| FAM-11 | The mother's app is an **extra**. No clinical step depends on her having it; everything important also goes by SMS. | P0 | By design |

### Module L — Offline and sync (OFF)

| ID | Requirement | Pri | Status |
|---|---|---|---|
| OFF-1 | **Installable PWA** with an offline shell (manifest, service worker, Mama Care logo icons). | P0 | Partial (manifest and service worker built; final logo icons to add) |
| OFF-2 | **Encrypted local store** (IndexedDB via Dexie): outbox, cached mothers and referrals, drafts. AES-GCM with a key derived from the passphrase (PBKDF2). Over plain `http` a clearly labelled fallback is used; production requires HTTPS. | P0 | Built |
| OFF-3 | **Outbox** with client UUIDs and idempotency keys; replay in order on reconnect, on app open and on "Sync now". | P0 | Built |
| OFF-4 | **Sync centre** (D5): outbox items with state (Not yet sent, Sent, Failed with reason), last sync time, storage use, lock time, notification permission, simulate-offline switch (demo). | P0 | Built |
| OFF-5 | **Not yet sent** banner on every relevant screen while anything is pending. | P0 | Built |
| OFF-6 | **Background Sync** where supported (Chrome on Android) retries when the app is closed. | P1 | To build |
| OFF-7 | **Conflict policy:** the server is the authority; writes are append-only observations, so conflicts are limited to demographic edits (last write wins with audit). | P1 | By design |
| OFF-8 | **Failure handling:** a rejected outbox item (validation error) stays visible with the reason and a way to edit and resend; it is never silently dropped. | P1 | Partial |
| OFF-9 | **Update safety:** new app versions take over automatically; on sign-in screens the page reloads at once, elsewhere a banner waits for a tap so a form is never wiped. | P0 | Built |
| OFF-10 | **Cache of the last-synced list** lets the Mothers list and profile open offline with a clear "as of" time. | P0 | Built |
| OFF-11 | **Remote wipe:** an administrator can mark a user as removed; the next connection clears that phone's local data. | P1 | To build |
| OFF-12 | An offline referral **cannot alert anyone**; the screen says so and prompts a phone call. | P0 | Built |

### Module M — Admin console (ADM)

The console is the same app at the admin role, responsive from phone to desktop (Figma page 3).

| ID | Requirement | Pri | Status |
|---|---|---|---|
| ADM-1 | **Dashboard:** referrals sent, acknowledged under 60 s, open and escalating (with live timers), unresolved Hb flags, unsent offline items; facility activity; needs-attention list. | P0 | Built |
| ADM-2 | **Users and roles:** list, search, invite, edit, disable (see USR-1 to USR-3). | P0 | Partial |
| ADM-3 | **Escalation chain editor:** per facility and type, levels with recipients, channels (push, SMS, call), offsets and repeat interval; versioned; running referrals keep their snapshot; "Discard" and "Save". | P0 | Built |
| ADM-4 | **Audit log:** search by user, record or action; entries cannot be edited or deleted; hash-chained and verifiable. | P0 | Built |
| ADM-5 | **Messages (templates):** list and edit SMS/push templates per language with variables; preview; version history. | P1 | To build (placeholder) |
| ADM-6 | **Reminders policy:** lead times, quiet hours, languages, consent rules. | P1 | To build (placeholder) |
| ADM-7 | **Duplicates queue:** candidate pairs, side-by-side compare, merge or "not a duplicate". | P2 | To build (placeholder) |
| ADM-8 | **HMIS export:** monthly summary for a facility and period as CSV (and a printable page): ANC1 and ANC4+ coverage, Hb tested, referrals made and acknowledged, deliveries, postnatal contacts. Shape agreed with the DHO. | P1 | To build (placeholder) |
| ADM-9 | **Facility management** (USR-5). | P1 | To build |
| ADM-10 | **Indicators page:** median and 90th percentile time to acknowledge, per-level acknowledgement, unacknowledged referrals, arrivals within 2 hours, missed-contact rate. | P1 | To build |
| ADM-11 | **Demo reset:** one click restores the synthetic seed (disabled unless `DEMO_RESET_ENABLED=true`). | P0 | Built |
| ADM-12 | **System health panel:** worker last-seen time, queue depth, last SMS/push failures. | P1 | To build |
| ADM-13 | Responsive layout: top bar with scrolling tabs on phones and tablets, sidebar on desktop, tables scroll inside their own box. | P1 | Built |

### Module N — Staff app shell and usability (APP)

| ID | Requirement | Pri | Status |
|---|---|---|---|
| APP-1 | **Home:** Due today, Overdue, Flagged, Unsent tiles from the server; Today's list; Register mother; search box. | P0 | Built |
| APP-2 | **Mothers:** search by name, ID, village, next of kin and phone (matches phone however typed), filter chips (All, Due, Overdue, Flagged, Unsent) with counts that follow the search, result count, clear button, `/` shortcut, paging for long lists. | P0 | Built |
| APP-3 | **Profile:** demographics, open flags, next of kin, timeline, actions (ANC visit, delivery, referral, message log). | P0 | Built |
| APP-4 | **Responsive staff layout:** bottom tabs on phones, tablet grid, left sidebar with account block and sign-out on laptops. | P0 | Built |
| APP-5 | **Receiving-desk landing:** a receiving clinician opens on Referrals; an account with no mothers works normally. | P0 | Built |
| APP-6 | **Accessibility:** WCAG 2.1 AA contrast, 48 px touch targets, focus order, labels, `aria-live` for timers and alerts, no colour-only signalling. | P1 | Partial |
| APP-7 | **Language:** English; Luganda for family messages first, staff UI later. | P1 | To build |
| APP-8 | **Low-end device performance:** first load under 3 s on a mid-range Android over 3G after cache; list of 500 mothers scrolls smoothly. | P1 | To verify |
| APP-9 | **Install prompt** with iOS guidance. | P1 | To build |
| APP-10 | **Empty, loading, error and offline states** designed for every screen. | P1 | Partial |

### Module O — Audit, privacy and compliance (AUD)

| ID | Requirement | Pri | Status |
|---|---|---|---|
| AUD-1 | **Every sign-in, view of a mother's record, payload view, lookup and change** writes an audit entry: user, facility, action, entity, time, and context. | P0 | Built |
| AUD-2 | **Append-only and hash-chained;** a verification job detects tampering. | P0 | Built (chain); verification job to add |
| AUD-3 | **Consent ledger:** every grant and withdrawal with who recorded it and when. | P0 | Built |
| AUD-4 | **Data minimisation** in lists, notifications and family views (principle 13). | P0 | Built |
| AUD-5 | **Right of access and correction** (DPPA): a process to export a mother's record and correct errors, with audit. | P2 | To build |
| AUD-6 | **Retention and deletion policy** documented and configurable; synthetic data is purgeable by the demo reset. | P1 | To build (policy) |
| AUD-7 | **Data residency decision** recorded: Neon, Render and Vercel in Frankfurt are acceptable for synthetic data only. Real data needs a Uganda-appropriate decision (D7). | P0 | Decision pending |
| AUD-8 | **Break-glass** access for emergencies, with a reason and an alert to the in-charge. | P2 | To build |

### Module P — Community (COM)

A forum inside the app where a mother asks and other mothers, nurses and doctors reply (`docs/community.md`).

| ID | Requirement | Pri | Status |
|---|---|---|---|
| COM-1 | A mother **asks, replies, votes and reports**; nurses and doctors reply with a badge the server derives from their role; next of kin read only. | P1 | Built (contract v2.9) |
| COM-2 | **Anonymous by default:** a random handle, never her name, phone, facility or ID; no response carries who she is. Posts cannot carry phones, emails, links or IDs. | P0 | Built (tested by scanning every response) |
| COM-3 | **Rooms**, including a room **hosted by nurses and doctors** whose answers come first. | P1 | Built (5 rooms) |
| COM-4 | **Search**, sort (newest, most helpful, not answered yet) and a room filter. | P1 | Built |
| COM-5 | **Danger-sign banner** on a draft or post that mentions an emergency sign; informs, never blocks. Wording provisional. | P0 | Built |
| COM-6 | **Reports and moderation:** one report per person, three fold it, staff hide with a reason (author told in-app) or keep it; audited with ids only. | P0 | Built |
| COM-7 | **In-app reply notices** to the mother; never SMS or push, never the reply's words. | P1 | Built |
| COM-8 | Languages (Luganda, Runyankole), photos, following a topic, push for replies, editing a post, a block list, an administrator policy screen for the limits. | P2 | To build |

---

## 8. State machines and timing rules

### 8.1 Referral state machine (authoritative: `packages/shared/src/referral-state.ts`)
```
CREATED ──► QUEUED ──► DISPATCHED ──► DELIVERED ──► ACKNOWLEDGED ──► ARRIVED ──► CLOSED
   │                       │              │              │
   └───────────────────────┘              ▼              └──► CLOSED_NOT_ARRIVED
                                      ESCALATING ──► ACKNOWLEDGED
                                          │
                                          └──► CLOSED_UNACKNOWLEDGED
```
Rules:
- The server is the only authority on state; clients send events.
- `DISPATCHED` can move straight to `ESCALATING` or `ACKNOWLEDGED` because a delivery receipt can lag; the clock counts from **dispatch**, not delivery.
- A repeat of the current state is a no-op (idempotent replay), except `ESCALATING`, which re-enters on each level.
- Terminal states: `CLOSED`, `CLOSED_NOT_ARRIVED`, `CLOSED_UNACKNOWLEDGED`.
- The ladder runs while the state is `DISPATCHED`, `DELIVERED` or `ESCALATING`.

### 8.2 Default escalation ladder
| Level | Offset from T0 | Audience | Channels |
|---|---|---|---|
| L1 | 0 s | On-duty receiving desk | Push + SMS |
| L2 | +15 s | Next contacts | Push + SMS |
| L3 | +30 s | Facility in-charge | Push + SMS |
| L4 | +45 s | Fallback (district focal person) | SMS + call (label) |
| Repeat | every 120 s from the last level | The whole chain again | As above |

T0 is server acceptance of the referral. Offsets, recipients, channels and the repeat interval are **configurable** per facility and referral type (mental health runs at a different pace). The starting repeat interval is a proposal to set with the pilot facility.

### 8.3 Contact and reminder timing (indicative, configurable)
- **ANC contacts:** 8-contact model; the weeks are configuration. The clinical advisor confirms the schedule.
- **Reminders:** 2 days and 2 hours before; missed contact +1 day and +3 days; no non-urgent messages in quiet hours (default 21:00 to 07:00 Africa/Kampala).
- **Postnatal:** today day 3, day 7 and day 42 (`PNC_DAYS`); recommended to add 24 hours and widen day 7 to a 7 to 14 day window. Configurable.
- **Idle lock:** 5 minutes. **Access token:** 12 hours. **SMS code:** 10 minutes, 5 tries, one use.

---

## 9. Data model and API surface

### 9.1 Data model (summary of `apps/api/prisma/schema.prisma`)
Primary tables: `facility`, `user`, `user_facility_role`, `mother`, `next_of_kin`, `consent`, `pregnancy_episode`, `contact`, `observation`, `risk_flag`, `screening`, `delivery`, `newborn`, `referral`, `referral_payload` (encrypted), `escalation_chain`, `escalation_step`, `notification`, `self_report`, `family_sharing`, `family_code`, `audit_entry` (hash chain).

Conventions: UUIDv7 ids; timestamps in UTC; `client_time` and `server_received_at` on writes; idempotency keys on create routes; per-facility mother codes plus a global Mama Care ID; all personal fields minimised in logs. The device-approval table was removed from the product (access is controlled by users and roles per facility).

**Additions needed for the full prototype:** `reminder` and `reminder_policy`; `template` and `template_version`; `duplicate_candidate`; `push_subscription`; `facility` contact fields; `referral_event` (history, cancellations, re-routes); `pre_referral_treatment`, `transport`; `newborn_care_action`; `mental_health_screening`; `maternal_death_record` (restricted); `rule_set` and `rule_set_version`.

### 9.2 API (authoritative: `packages/shared/src/contract.ts`, `docs/api-contract.md`)
Today's routes (all validated by zod; every response asserted in tests):

| Area | Routes |
|---|---|
| Auth | `POST /auth/login`, `POST /auth/logout`, `GET /me` |
| Mothers | `GET /mothers`, `POST /mothers`, `POST /mothers/lookup`, `POST /mothers/duplicate-check` (contract only), `GET /mothers/:id/timeline`, `GET /mothers/:id/messages`, `POST /mothers/:id/visits`, `POST /mothers/:id/observations`, `POST /mothers/:id/delivery` |
| Flags and home | `GET /flags/:id`, `POST /flags/:id/acknowledge`, `GET /home/summary` |
| Referrals | `GET /referrals`, `POST /referrals`, `GET /referrals/:id`, `POST /referrals/:id/acknowledge`, `.../arrive`, `.../close`, `GET /referrals/stream` (SSE) |
| Admin | `GET /admin/dashboard`, `GET/POST /admin/users`, `GET/PUT /admin/chains/:facilityId/:type`, `GET /admin/audit`, `POST /admin/demo/reset` |
| Family | `POST /family/request-code`, `POST /family/verify`, `GET /family/demo-accounts` (demo only), `GET /family/me`, `PUT /family/sharing`, `POST /family/reports`, `POST /family/help` |
| Health | `GET /health` |

**Routes to add for the full prototype** (each added to `contract.ts` first, with request and response schemas and tests): `PATCH /admin/users/:id`, `POST /admin/users/:id/reset`, `GET/POST/PATCH /admin/facilities`, `GET/PUT /admin/templates/:code/:lang`, `GET/PUT /admin/reminder-policy`, `GET /admin/duplicates`, `POST /admin/duplicates/:id/resolve`, `GET /admin/export/hmis`, `GET /admin/indicators`, `POST /referrals/:id/cancel`, `POST /referrals/:id/reroute`, `POST /referrals/:id/feedback`, `POST /mothers/:id/newborn`, `POST /mothers/:id/postnatal`, `POST /mothers/:id/screenings`, `PUT /mothers/:id`, `POST /push/subscribe`, `POST /sms/inbound` (gateway webhook), `GET /admin/system`.

**Rules for contract changes (from `CLAUDE.md`):** change `contract.ts` first; a change needs a PR reviewed by **both** owners; add the route test and the mock; never add, rename or retype a field without updating the contract.

---

## 10. Clinical safety and governance

### 10.1 Intended use (prototype statement)
Mama Care is **decision support and care coordination** software. It does not diagnose, prescribe or replace clinical judgement. It is for demonstration on synthetic data. It must not be used for real patients until the clinical, legal and regulatory reviews are complete.

### 10.2 Clinical content governance
- A **named clinical advisor** (obstetrician or senior midwife) owns every clinical threshold, schedule, instrument and message. The rule set file carries a version and an approver.
- Clinical content is **configuration**, versioned, and shown in the product with its version (for example "Rules v0.1.0-provisional").
- Any change to clinical content requires a recorded approval, a regression test and a release note.
- Local guidance prevails over defaults: the Uganda Ministry of Health clinical guidelines and the WHO ANC and postnatal recommendations are the references.

### 10.3 Regulatory and legal
- **Data Protection and Privacy Act 2019:** consent, purpose limitation, minimisation, security, cross-border transfer, data subject rights. Real data waits for D7.
- **Medical device classification:** confirm with the national regulator whether the software, once it presents clinical flags, needs registration.
- **Referral and consent:** the consent wording for SMS to next of kin and for cross-facility lookup is reviewed by legal.

### 10.4 Hazard log (starting set; owned by the clinical advisor)
| # | Hazard | Possible harm | Mitigation in the product | Severity |
|---|---|---|---|---|
| H1 | Referral sent offline looks delivered | Nobody is alerted, delay in care | "Not yet sent" state, explicit "Nobody has been alerted. Phone the facility.", outbox | Critical |
| H2 | Alert goes to nobody or the wrong person | Referral unseen | Chain snapshot, multi-level escalation, repeat every 2 min, dashboard of unacknowledged referrals | Critical |
| H3 | Escalation timers stop after a restart | Referral silently stalls | State in the database, restart fires overdue steps, worker health panel | Critical |
| H4 | Missing result treated as normal | Anaemia or hypertension missed | `UNRESOLVED` flag is persistent and visible; counted on the dashboard | High |
| H5 | Wrong rule threshold | Missed or excess flags | Provisional label, versioned rule set, clinical sign-off, flags never block | High |
| H6 | Duplicate mother records | Missed history, wrong results | Duplicate check, Mama Care ID, lookup, merge queue | High |
| H7 | Patient detail leaks in SMS or push | Privacy harm | Templates carry facility and code only; automated test | High |
| H8 | Next of kin sees diagnosis | Privacy and stigma | Family view limited to shared items; tested | High |
| H9 | Stolen or shared phone | Record exposure | Encrypted store, idle lock, remote wipe, per-request role checks | High |
| H10 | Clock drift on a phone | Wrong times in the record | Server times are the authority; `client_time` kept for audit only | Medium |
| H11 | Wrong facility or mother selected | Wrong referral | Payload preview, confirmation of mother and destination before sending | High |
| H12 | Alert fatigue | Real alerts ignored | Referral alerts only; reminders never use the alert path; tuning of repeat interval | Medium |
| H13 | Stale cached list offline | Decisions on old data | "As of" time on every cached screen | Medium |
| H14 | Mental-health answers exposed | Harm and stigma | Higher restriction, never in family views | High |
| H15 | Admin edits a chain mid-referral | Running referral changes recipients | Chain snapshot at creation | High |

Each hazard needs an owner, a verification test and a residual-risk decision before any real-world use.

---

## 11. Non-functional requirements

| Area | Requirement |
|---|---|
| **Availability** | Demo: API and worker restart automatically; `/health` checks the database; no single point (a worker restart must not lose a referral). |
| **Latency** | API p95 under 500 ms (same region as the database); referral create to L1 notification under 3 s; SSE event under 2 s from state change. |
| **Realtime** | Timers on screen are driven by server `nextDueAt` values, never the phone clock. |
| **Offline** | Core staff flows work with no network (register, ANC, refer); everything queued is encrypted and replayed once. |
| **Devices and browsers** | Mid-range Android Chrome (primary), Samsung Internet, desktop Chrome, Edge, Firefox, Brave. iOS Safari for the family app. 360 px minimum width. |
| **Network** | Usable on 3G; payloads small; list endpoints paged; no blocking on large assets. |
| **Security** | TLS everywhere; argon2; per-request role checks; rate limits on sign-in and code requests; secrets only from environment; CORS allow-list; hash-chained audit; encrypted payloads and local data; dependency audit in CI; no tokens in URLs. |
| **Privacy** | Principle 3 and 13; DPPA mapping; consent ledger; minimal logs (no personal data in application logs). |
| **Observability** | Structured logs with request ids, error tracking, uptime checks, worker heartbeat, queue depth, notification failure counts. |
| **Backups and recovery** | Database point-in-time recovery enabled; a documented restore drill; the demo reset as a recovery path for the synthetic dataset. |
| **Accessibility** | WCAG 2.1 AA; screen-reader labels; keyboard navigation; reduced motion respected. |
| **Localisation** | English first; Luganda for family messages; all strings externalised; dates in local format and Africa/Kampala. |
| **Maintainability** | One owner per package; contract-first changes; tests required on every PR; Prisma migrations by one owner; migrations are additive and reviewed. |
| **Cost** | Prototype on free or low tiers except the always-on API and worker (about USD 14 a month). |

---

## 12. Architecture, environments and deployment

### 12.1 Architecture
```
Phone / laptop (PWA, React 19 + Vite + Tailwind 4, Dexie + WebCrypto, TanStack Query)
        │  HTTPS (Bearer token, SSE for live timers)
        ▼
  API (NestJS, Prisma)  ──────────►  PostgreSQL (Neon, Frankfurt)
  Worker (NestJS, escalation + reminders)  ◄────────┘
        │
        ├── SMS provider interface → mock | Africa's Talking sandbox
        └── Web Push (VAPID)
packages/shared: zod schemas, contract, referral state machine, risk rules (used by web, api, tests)
```

### 12.2 Environments
| Environment | Web | API and worker | Database | Purpose |
|---|---|---|---|---|
| Local | Vite dev (5173) | `pnpm dev:api`, `pnpm dev:worker` | Docker Postgres (5434) or a Neon dev branch | Development |
| Test (CI) | n/a | In-process | Disposable Postgres | Contract and ladder tests |
| Demo (today) | Vercel, `apps/web` | Render web service (API); **worker to add** | Neon `production` branch (synthetic) | Pitch and review |
| Staging (next) | Vercel preview | Render | Neon staging branch | Pre-release checks |

### 12.3 Deployment facts and rules
- **Web:** Vercel, root `apps/web`, config in `apps/web/vercel.json`; `VITE_API_URL` = the API address; never use *Redeploy* on an old deployment (it replaces newer builds).
- **API:** Render in **Frankfurt** (next to the database); build `pnpm build:shared && pnpm --filter @mama-care/api build`; start `pnpm --filter @mama-care/api start`; health check `/health`; `CORS_ORIGINS` = the web address.
- **Worker:** a separate always-on Render Background Worker with the **same** environment; start `pnpm --filter @mama-care/api start:worker`. **Required for escalation; not deployed yet.**
- **Database migrations:** run `prisma migrate deploy` against the direct (non-pooled) Neon URL **before** deploying code that needs them. The pooled URL (`-pooler`, `pgbouncer=true`) is for the running app.
- **Secrets:** `DATABASE_URL`, `DIRECT_URL`, `JWT_SECRET`, `PAYLOAD_KEY_HEX` and later VAPID and SMS keys live only in the host dashboards. Rotate the Neon password and generate fresh secrets before any public demo.
- **Demo flags:** `DEMO_RESET_ENABLED` and `FAMILY_DEMO_CODES` are on for the demo and **off** anywhere else.
- **Free-tier caveat:** free API plans sleep; escalation needs always-on plans.

### 12.4 CI and quality gates
GitHub Actions on every PR: install, build shared, typecheck all packages, unit tests, web mock-contract tests, and the API contract tests against a disposable Postgres service (currently skipped without a database: to add). A PR touching `contract.ts` needs both owners.

---

## 13. Delivery plan

### 13.1 Pitch-critical checklist (before Sun 13 Dec 2026, 16:00)
Order matters; items are P0.

1. **Host the escalation worker** (always-on) with the same environment as the API; verify L1 to L4 fire on the deployed system and the dashboard shows "Escalating now".
2. **Run the full demo path on the deployed URL** with two devices (sender and receiving desk) and fix what breaks (§14.4).
3. **Wire the web client to server-sent events** or keep 1 s polling, whichever is stable, and confirm timers match across two devices.
4. **Rotate secrets** (Neon password, `JWT_SECRET`, `PAYLOAD_KEY_HEX`), regenerate the Render and Vercel variables.
5. **Neon:** disable scale-to-zero or warm the database a minute before; API on a non-sleeping plan.
6. **Record a backup demo video** of the full path.
7. **Rehearsal drills** at 11:30 and 14:00; freeze at 12:00; final run on the deployed URL 14:30 to 15:30.
8. **Printed one-pager** of demo accounts, steps and fallback (local laptop plus hotspot).

### 13.2 After the pitch — phases for the fully working prototype
| Phase | Scope | Exit criteria | Indicative duration |
|---|---|---|---|
| **P1 — Harden the core** | Worker hosting and heartbeat; SSE in the web client; CI with a Postgres service; error tracking; contract coverage for all routes; fake-clock ladder test in CI; session expiry (AUTH-9); refresh-token cookie (AUTH-10); NOT-5 automated check | CI green with DB; 20 offline/online cycles with 0 duplicates; ladder test passes | 1 to 2 weeks |
| **P2 — Real notifications** | Web Push (VAPID), Africa's Talking sandbox, delivery receipts, inbound `ACK` SMS, retries, quiet hours, templates (EN) | A referral alerts a second device by push and SMS with no-detail text; `ACK` by SMS acknowledges | 1 to 2 weeks |
| **P3 — Clinical completeness** | ANC v2.4 test forms, danger-sign checklist, referral handover (REF-2 to REF-5), pre-referral treatment, back-referral, cancel and re-route, newborn and postnatal module, mental-health screening (after instrument choice), risk rules for new tests (after sign-off) | Clinical advisor signs the rule set and forms; hazard log reviewed | 3 to 4 weeks |
| **P4 — Reminders and family** | Reminder scheduler and policy, follow-up inbox actions, Luganda messages, family triage view, install prompts | Reminders sent to consenting recipients only; suppressed otherwise | 2 weeks |
| **P5 — Admin and reporting** | User edit and disable, facility management, templates, reminders policy, duplicates queue, HMIS export, indicators, system health | Admin can run the pilot without a developer | 2 to 3 weeks |
| **P6 — Pilot readiness** | Accessibility audit, performance on low-end devices, Uganda data-protection review (D7), residency decision, backup and restore drill, training material, pilot facility configuration | D7 complete; clinical sign-off complete; first facility trained | 3 to 4 weeks |

### 13.3 Ownership
| Package | Owner | Notes |
|---|---|---|
| `apps/web` | shadrack-ss | UI, offline store, adapters, PWA |
| `apps/api`, Prisma schema and migrations | ciscocherop | One owner for schema and migrations |
| `packages/shared`, `contract.ts` | Both | Changed by one person at a time; both review |
| Clinical content | Clinical advisor (to be named) | Sign-off gate |

---

## 14. Test strategy and acceptance

### 14.1 Layers
- **Unit:** risk rules (every threshold, every missing-result case), referral state machine (every legal and illegal transition), escalation timing (`dueAt`), search and matching helpers, crypto helpers.
- **Contract:** every route's real response passes `assertContract`; every request body parses with the route's schema; the web mock passes the same schemas.
- **API integration (real database):** full demo path; family access; mother IDs and lookup; role enforcement (clinician refused on admin routes); idempotent replays; audit entries.
- **Fake-clock ladder test:** referral at T0; L1 to L4 at 0, 15, 30, 45 s; repeat at +120 s; acknowledge cancels the rest; worker restart mid-ladder; two workers never fire the same step.
- **Offline tests:** create referral offline, reload, reconnect, exactly one referral; reject and retry of an invalid item; a locked phone keeps unsent data.
- **End-to-end (browser):** sign in, register, ANC with missing Hb, refer, escalate, acknowledge, arrive, close; family sign-in and help; admin chain edit changes a new referral's ladder.
- **Security:** token on wrong route family, role escalation attempts, rate limit on sign-in and code, CORS, no secrets in the bundle, payload encryption at rest.
- **Privacy:** snapshot tests that every notification template contains no personal data; family view contains only shared items.
- **Accessibility and device:** axe checks on key screens; manual run on a low-end Android over throttled 3G.

### 14.2 Definition of done (per feature)
Contract updated first; tests added at the right layer; works offline where the pathway needs it; role enforced on the server; audit entry where data is viewed or changed; empty, loading, error and offline states handled; responsive from 360 px to desktop; no patient detail in notifications; documentation (`api-contract.md`) updated; reviewed by the right owner(s).

### 14.3 Traceability
Each requirement ID maps to a test file or scenario in the repository. The test names reference IDs (for example `REF-13`). A coverage table is kept in `docs/roadmap.md`.

### 14.4 Demo acceptance script (the gate for the pitch)
Run on the **deployed** URLs with two phones or a phone and a laptop. All steps must pass five times in a row.

| # | Step | Expected result | Pass |
|---|---|---|---|
| 1 | Prossy (`KAM-001`) opens the app | Home shows tiles and today's list; signed in as nurse at Kamwokya HC III | ☐ |
| 2 | Open **Nakato Harriet**; record an ANC contact with BP and Hb "Not performed" | An **UNRESOLVED** Hb flag appears with its rule text and stays open | ☐ |
| 3 | Switch the phone offline; create an **urgent** referral to Nakasero HC IV | Payload preview shown; "Not yet sent" banner and the call prompt | ☐ |
| 4 | Go online | Outbox syncs; the tracker shows Sent; exactly one referral exists | ☐ |
| 5 | Dr. Okello (`NAK-001`) on the second device does nothing | L1 alert at once, L2 at 15 s, L3 at 30 s, L4 at 45 s; timers match on both devices | ☐ |
| 6 | The admin dashboard shows it under "Escalating now" | Level and timer visible | ☐ |
| 7 | Dr. Okello opens the referral and **acknowledges** | Timer stops; sender sees "Acknowledged by Dr. Okello"; one audit entry | ☐ |
| 8 | Show the next-of-kin SMS in the message log | Short consent-based text with facility and code only | ☐ |
| 9 | Record **arrival** and **outcome** | State moves to Closed; timeline shows the story | ☐ |
| 10 | Sign in as Moses Nakato (next of kin) | Sees only what Harriet shares; no results or diagnosis | ☐ |
| 11 | Admin dashboard | Time to acknowledge, escalation chain, audit log | ☐ |
| 12 | Demo reset | Seed restored in one click | ☐ |

Fallback: a recorded video of the same path and a local laptop with a phone hotspot.

---

## 15. Seed data and demo environment

**All data is synthetic.** The seed (`apps/api/src/demo/seed.ts`) is shared by `prisma db seed` and `POST /admin/demo/reset`.

- **Facilities (5):** Kamwokya HC III, Nakasero HC IV, Kisenyi HC II, Mukono HC IV, Mbarara RRH.
- **Staff accounts (one per role):** `KAM-001` Prossy (nurse, Kamwokya, sender), `NAK-001` Dr. Okello (receiving clinician, Nakasero), `ADM-001` facility administrator (at Kamwokya and Nakasero, which exercises the facility chooser). The demo passphrase is public and only for synthetic data.
- **Mothers:** 38 at Kamwokya, each with two next of kin; 31 with a phone; **13 with an unresolved Hb flag, 22 flagged, 6 overdue**. Highlights: **Nakato Harriet** (M-0001, Bukoto, unresolved Hb, her own and Moses's family sign-in) and **Amina Nakato** (M-0002, a finding flag).
- **Family accounts:** 107 (31 mothers and 76 next of kin), listed with search in demo environments.
- **Chains:** Nakasero's urgent chain with four levels at 0, 15, 30 and 45 s.
- **Reset:** the admin "Reset demo" returns every table to this state. Over a remote database it is slow; for a full reseed use a local seed and a bulk copy.
- **Seed to extend for the full prototype:** postnatal and newborn examples, a delivered mother, a closed referral history for the dashboard, reminders in several states, a duplicate pair, a mother with a mental-health screening, a facility with no mothers (the receiving desk).

---

## 16. Risks, assumptions and open decisions

### 16.1 Risks
| Risk | Impact | Mitigation |
|---|---|---|
| Worker not hosted or asleep | The centrepiece (escalation) fails live | Always-on worker, heartbeat panel, local-laptop fallback, video |
| Venue network slow or down | Demo fails | Local API plus hotspot; recorded video |
| Web push does not fire on a demo phone | Weak wow moment | In-app alert plus visible SMS preview; iOS needs home-screen install |
| Neon cold start or remote latency | Slow first request | Disable scale-to-zero, warm up, same region as the API |
| Browser or phone keeps an old saved app | Users see old bugs | Auto-update with a banner; one-time cache clear for old installs |
| Clinical content not signed off | Cannot be shown as validated | Provisional labels everywhere; named advisor; versioned rules |
| Scope creep from Figma gaps | Demo path unfinished | The cut order: HMIS export, duplicates queue, template editor, reminder policy, then others |
| Contract drift between web and API | Broken screens | Contract-first rule, mock tested against the same schemas |
| Secrets exposed in chat or logs | Data breach | Rotate before the pitch; secrets only in dashboards |
| PWA limits (no native SMS, offline timers unreliable, weaker at-rest protection) | Product limitation | Server-side timers; SMS from the gateway; document as a known limitation |

### 16.2 Assumptions
Pilot facilities have intermittent mobile data and shared or basic phones; Chrome on Android is the main client; the facility has at least two staff phones for escalation; an SMS gateway with a sender ID is obtainable; district focal persons will join the chain.

### 16.3 Decisions needed (owner and by when)
| # | Decision | Owner | Needed by |
|---|---|---|---|
| D1 | Name the **clinical advisor** and the sign-off process | Product | Before P3 |
| D2 | **Mental-health instrument** and language versions | Clinical advisor | Before MH work |
| D3 | **ANC contact weeks** and risk thresholds approved | Clinical advisor | Before pilot |
| D4 | **SMS gateway:** mock only, or Africa's Talking sandbox and sender ID | Product | Start of P2 |
| D5 | **Data residency** for real data (D7) | Legal and product | Before any real data |
| D6 | **HMIS export shape** with the District Health Office | Product, DHO | Start of P5 |
| D7 | **Luganda translations** and who verifies them | Product, clinical | Start of P4 |
| D8 | Hosting for production (staying on Render and Vercel or a Uganda-local host) | Product, backend | End of P1 |
| D9 | **Back-referral** content and who owns it at the receiving facility | Clinical advisor | Start of P3 |
| D10 | Repeat interval for unacknowledged referrals at the pilot facility | Pilot facility | Before pilot |

---

## 17. Appendices

### 17.1 Role-by-screen map
| Screen | Nurse | Clinician | Admin | Mother | Kin |
|---|---|---|---|---|---|
| Home, Mothers, Profile | Yes | Yes | No | No | No |
| ANC visit, Delivery, Postnatal | Yes | Yes | No | No | No |
| Referral create | Yes | Yes | No | No | No |
| Receiving desk, referral detail | If in chain | Yes | No | No | No |
| Sync centre, Settings | Yes | Yes | No | No | No |
| Admin console | No | No | Yes | No | No |
| Family app | No | No | No | Yes | Restricted |

### 17.2 Provisional risk rule table (for developers; clinical sign-off required)
| Rule | Provisional value | Flag |
|---|---|---|
| Systolic BP elevated / high | 140 / 160 mmHg | ELEVATED / HIGH |
| Diastolic BP elevated / high | 90 / 110 mmHg | ELEVATED / HIGH |
| Haemoglobin elevated / high risk | below 11 / below 7 g/dL | ELEVATED / HIGH |
| Maternal age | under 18; 35 and over | ELEVATED |
| High parity | 5 and over | ELEVATED |
| Required Hb | due from week 14; missing or pending | UNRESOLVED |
| Candidate (v2.4 tests) | See RISK-8 | Pending sign-off |

References for the clinical advisor: WHO recommendations on antenatal care (2016), WHO recommendations on postnatal care, Uganda Clinical Guidelines. Values are placeholders until confirmed.

### 17.3 Danger signs (indicative, for the ANC checklist and the mother's check-in)
Vaginal bleeding; severe or persistent headache; blurred vision; convulsions or fits; fever; severe abdominal pain; reduced or absent baby movements; leaking of fluid; difficulty breathing; swelling of the face or hands; severe vomiting. **Postnatal and newborn:** heavy bleeding, foul discharge, fever, severe headache, wound problems, poor feeding, fast breathing, jaundice, cord infection, convulsions. Wording and local-language versions need clinical sign-off.

### 17.4 Referral reasons (configurable starter list)
Severe pre-eclampsia or eclampsia; antepartum haemorrhage; postpartum haemorrhage; prolonged or obstructed labour; preterm labour; malpresentation; previous caesarean in labour; severe anaemia; suspected sepsis; reduced fetal movement or fetal distress; premature rupture of membranes; retained placenta; newborn complication; mental health concern; other (free text).

### 17.5 Message templates (English; **Luganda to be translated and verified**)
All carry facility name and a short code only.
- **Referral alert (staff):** `Mama Care: {URGENCY} referral {CODE} from {FACILITY}. Open the app to respond.`
- **Next of kin (consented):** `Mama Care: A referral was made from {FACILITY}. Reference {CODE}. Please contact the clinic.`
- **ANC reminder (mother):** `Mama Care: Your clinic visit is on {DATE} at {FACILITY}. See you there.`
- **Missed visit (mother):** `Mama Care: We missed you at {FACILITY}. Please come as soon as you can.`
- **Family sign-in code:** `Mama Care: your code is {CODE}. It expires in 10 minutes.`
- **Staff invite:** `Mama Care: you have been invited to {FACILITY}. Sign in with your staff ID.`

### 17.6 Escalation configuration example
```json
{
  "facilityId": "…",
  "type": "URGENT",
  "version": 3,
  "repeatEverySeconds": 120,
  "levels": [
    { "level": 1, "offsetSeconds": 0,  "label": "Receiving desk",       "userIds": ["…"], "channels": ["PUSH", "SMS"] },
    { "level": 2, "offsetSeconds": 15, "label": "Facility in-charge",   "userIds": ["…"], "channels": ["PUSH", "SMS"] },
    { "level": 3, "offsetSeconds": 30, "label": "District focal person", "userIds": ["…"], "channels": ["PUSH", "SMS"] },
    { "level": 4, "offsetSeconds": 45, "label": "Fallback",             "userIds": ["…"], "channels": ["SMS", "CALL"] }
  ]
}
```

### 17.7 Requirement index by priority (quick view)
- **P0, must work on the deployed demo:** AUTH-1 to 6, 8, 13 to 16; REG-1 to 6, 12; ANC-1 to 5, 10, 12, 13; RISK-2 to 7, 10; REF-1, 2 (core), 6 to 11, 13 to 17, 24; NOT-1 (mock), 4 to 7; DEL-1, 2; FAM-1 to 5, 7, 8; OFF-1 to 5, 9, 10, 12; ADM-1, 3, 4, 11; APP-1 to 5; AUD-1 to 4. **Open P0 gaps: the hosted worker (REF-9) and the automated no-detail assertion (NOT-5).**
- **P1, needed for a fully working prototype:** the rest of the tables marked P1.
- **P2, stretch:** REG-11, ANC-9, ANC-11, REF-21, REM-6, PNC-4, PNC-5, FAM-10, ADM-7, AUD-5, AUD-8.

### 17.8 Change log
| Version | Date | Change |
|---|---|---|
| 1.0 | 12 Dec 2026 | First full PRD for the fully working prototype; statuses reflect `master` at commit `5f732bc` plus the `render.yaml` and web-only Vercel setup |
