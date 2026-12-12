# API contract (draft v0)

Base path `/api` in the PWA (proxied to the Nest service). JSON, TLS only. Schemas live in `packages/shared/src/schemas.ts`; if this file and the schemas disagree, fix the disagreement in the same PR. All writes carry a client UUIDv7 `id` and an `idemKey`; a repeated key returns the earlier answer. Roles are enforced server-side. Status: **live** = implemented, **todo** = agreed shape, not built.

| Method and route | Purpose | Role | Status |
|---|---|---|---|
| `GET /health` | Liveness and DB check | none | live |
| `POST /auth/login` | `{ identifier, passphrase, deviceId }` to access token + httpOnly refresh cookie | none | todo (M1) |
| `POST /auth/refresh`, `POST /auth/logout` | Rotate or end session | any | todo (M1) |
| `GET /me` | User, facilities and roles at each (source of truth for the UI) | any | todo (M1) |
| `GET /mothers?facilityId&q&risk` | List/filter mothers | NURSING, CLINICAL | todo (M2) |
| `POST /mothers` | `registerMotherSchema`: mother, 2 next of kin, consents | NURSING, CLINICAL | todo (M2) |
| `GET /mothers/:id` | Profile with timeline; writes an audit entry | NURSING, CLINICAL | todo (M2) |
| `POST /episodes/:id/contacts` | ANC visit with observations (`resultStatus` mandatory); server re-runs risk rules | NURSING, CLINICAL | todo (M2) |
| `POST /referrals` | `createReferralSchema`; starts the clock at server acceptance (T0) | NURSING, CLINICAL | live (no auth yet) |
| `GET /referrals?direction=in|out` | Receiving-desk and sender lists | NURSING, CLINICAL | todo (M3) |
| `GET /referrals/:id` | Detail incl. payload (decrypted for receiving facility only) | receiving facility | todo (M3) |
| `POST /referrals/:id/acknowledge` | First acknowledgement cancels pending steps; repeat is a no-op | receiving facility | live (no auth yet) |
| `POST /referrals/:id/arrive`, `POST /referrals/:id/close` | Arrival; closure with who and why | receiving facility | close live, arrive todo |
| `GET /referrals/stream` | Server-sent events: state and next-due time per referral | NURSING, CLINICAL | todo (M3) |
| `POST /sync/push`, `GET /sync/pull?cursor` | Outbox replay, `EntryResult[]` per entry; pull by `sync_seq` | any signed-in | todo (M4) |
| `POST /push/subscribe` | Register Web Push subscription for the device | any signed-in | todo (M4) |
| `GET/POST /admin/users`, `/admin/devices`, `/admin/facilities/:id/chain` | Users, device approval, escalation chain | ADMIN | todo (M6) |
| `GET /admin/dashboard`, `GET /admin/audit`, `POST /admin/reset` | Time to acknowledge, audit log, restore seed | ADMIN | todo (M6) |

## Referral states
`CREATED, QUEUED, DISPATCHED, DELIVERED, ESCALATING, ACKNOWLEDGED, ARRIVED, CLOSED, CLOSED_NOT_ARRIVED, CLOSED_UNACKNOWLEDGED` (see `packages/shared/src/referral-state.ts`). The server is the only authority on state; clients send events.

## Errors
`400` validation (zod issues), `401` no session, `403` wrong role/facility, `409` invalid state transition or duplicate-with-different-body, `422` rule violation (e.g. missing closure reason).
