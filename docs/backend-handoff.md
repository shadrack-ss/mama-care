# Backend handoff: what changed in contract v2

For the backend owner. The contract (`packages/shared/src/contract.ts`) now matches a real, online-only server instead of the web mock. Full detail: `docs/api-contract.md`.

## What the review found, and what v2 does

| # | Issue | v2 |
|---|---|---|
| 1 | Login returned no token | `POST /auth/login` returns `{ accessToken, session }`; every other call sends `Authorization: Bearer` |
| 2 | Acknowledge sent `actorName` | Empty body for referral and flag acknowledge; the server takes the user from the token |
| 3 | Visits sent display strings and client flags | Observations only (`code`, numeric `value`, `resultStatus`); the request is strict, so client `flags` are rejected; the server computes flags |
| 4 | Close sent only `reason` | `{ outcome, result?, note? }`; `outcome` picks the end state |
| 5 | Create referral had no payload | Kept: send `motherId` and `reason`; the server finds the episode and assembles the payload (**your service needs changing**) |
| 6 | `motherWire` was screen-shaped | Database-shaped: structured BP and Hb, `NONE/ELEVATED/HIGH`, nullable phone, blood group and kin, ISO `edd` |
| 7 | Doc and schema disagreed | The schema is the truth; the doc was rewritten to match (paths `/mothers/:id/...`, plain arrays, no pagination) |
| 8 | Routes without schemas | Added `GET /me`, logout, `GET /referrals/:id`, demo reset, the SSE event, and the error body |
| 9 | Error format | Contract is `{ error: { code, message, issues? } }`; add a **global exception filter** |
| 10 | Chain levels had no recipients | Each level has `userIds`; the worker notifies those users |

## New in v2.1: the referral payload

The receiving clinician cannot see the sender's mothers through `GET /mothers` (facility scoping), so `GET /referrals/:id` now returns a `payload` (`referralPayloadWire`): mother name, code and age, gestational weeks, blood group, latest BP and Hb, open flags, the sender's summary, sent by and at. Assemble it from the record when the referral is created, encrypt it, and return it only to the sending and receiving facility. List rows carry only `motherName` and `motherAge`. Do the same on your `POST /referrals`: it takes `motherId` and `reason`, and the payload is built server-side.

## Struck because the backend is online-only

- `/sync/push`, `/sync/pull`, `/sync/status` removed. The phone replays queued writes through the normal routes with idempotency keys.
- `unsentOfflineItems` on the dashboard: always `{ items: 0, devices: 0 }`.
- Offline unlock (A2) and outbox notes: purely client-side, not in the contract.
- Device approval is **removed** (v2.3): access is controlled by users and roles per facility.

## Your decisions, recorded

O1 no separate role (`CLINICAL` at the receiving facility) · O2 keep `edd` if given, else LMP + 280 days · O3 level 4 is a label only · O4 codes per facility, server-assigned · O5 same SMS provider interface for the family code · O6 district derived from the facility list.

## Migrations you need

`mother.code` and blood group · `referral.reason` · flag `status` · device `code`/`label`/`status` (later) · user `status` and `lastActiveAt` · chain per type if you keep it.

## How to check yourself

Every route's real response must pass `assertContract('<METHOD> <path>', 'response', body)` in a test, and request bodies must parse with the route's schema. The web mock is tested against the same schemas (`apps/web/src/api/mock.contract.test.ts`); copy that file's approach for the real routes.
