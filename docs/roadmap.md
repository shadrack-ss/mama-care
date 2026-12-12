# Build roadmap

Status key: **done** = scaffolded and compiling · **stub** = placeholder with a TODO · **todo** = not started.

## Foundations
| Item | Status | Notes |
|------|--------|-------|
| Monorepo, shared packages | done | npm workspaces |
| Referral state machine (SDD 7.1) | done | unit-tested, domain-agnostic |
| Risk engine incl. RISK-4 unresolved flag | done | thresholds **provisional** |
| Prisma schema (13-table ERD + sync/security columns) | done | no migration generated yet |
| Row-level security by `facility_id` | todo | SQL migration after `init`; sets role GUC per request |
| Hash-chained audit log | done | verification job still todo |
| Field-level encryption for referral payload | done | dev key only; secrets store needed |

## Server
| Item | Status |
|------|--------|
| Referral create / acknowledge / close with row lock | done (no auth yet) |
| Escalation worker (SKIP LOCKED, repeat cycle) | done, **sends nothing yet** |
| Notification service (consent, channel, language, content limit) | todo |
| SMS provider interface + inbound ack endpoint | todo (D1: gateway not selected) |
| Web Push (VAPID) | todo |
| Sync API (push outbox, pull by `sync_seq`) | todo |
| Auth: device registration, refresh tokens, roles | todo |
| Reminder scheduler + reminder policy | todo |
| Duplicate detection queue (REG-12) | todo |
| Facility dashboard queries, HMIS CSV export | todo |

## PWA
| Item | Status |
|------|--------|
| Passphrase unlock, wrapped data key, AES-GCM records | done (PBKDF2; Argon2id todo) |
| Outbox + priority lane + unsent-referral banner | done (logic only, no UI flow) |
| Persistent storage request | done |
| Registration, ANC, delivery, PNC, MH screening screens | todo |
| Referral create + acknowledge UI, `sms:` / `tel:` flows | todo |
| Sync state indicators, conflict resolution UI | todo |

## Blocked on external input
D1 SMS gateway · D2 MoH facility list · D3 screening instrument · D4 MoH ANC/PNC schedules · D7 legal review.
Hosting region is undecided until D7.

## SDD section 11 follow-up
Update SRS to name the PWA as prototype client; redraw the component diagram; confirm the 15 s interval with clinicians.
