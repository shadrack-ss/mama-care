# Real SMS (EgoSMS)

Mama Care sends its SMS through **EgoSMS (Pahappa Comms)**, the same gateway and client style as the shop POS
(`apps/api/src/notifications/egosms.ts`). Push notifications are still recorded only.

## What is sent
Referral alerts to the escalation chain; "referred", "cancelled" and "arrived" updates to consenting next of kin (only while the
mother shares referral updates); **visit reminders** to the mother and her consenting next of kin; **texts a nurse or doctor sends by hand**
(visit reminder, come to the clinic, call the clinic, or a short note); help requests; and the sign-in codes. Every text carries a facility name and a short reference code only, never a name,
village, diagnosis or result (the sender blocks any body that contains clinical words).

## Turn it on
Put these in the host's environment (Render: the API service). Never in git.

| Variable | Meaning |
|---|---|
| `EGOSMS_USERNAME`, `EGOSMS_PASSWORD` | The API username and password (EgoSMS dashboard, Settings, API Settings) |
| `EGOSMS_SENDER_ID` | Sender name, default `MamaCare` (the gateway may need to approve it) |
| `EGOSMS_API_URL` | Empty for the older platform (`www.egosms.co`); `https://comms.egosms.co/api/v1/json/` for an account made on the newer one |
| `SMS_ALLOWLIST` | **Demo environments:** the only numbers that receive a real SMS, comma-separated, any format |
| `SMS_POLL_MS` | How often the worker sends queued texts (default 2000) |
| `RUN_WORKER=true` | The worker sends the queue. Without a worker (embedded or `worker.ts`), queued texts wait |

## Safety: synthetic numbers must never be texted
The demo data has made-up phone numbers that may belong to real people. So when `FAMILY_DEMO_CODES` or
`DEMO_RESET_ENABLED` is `true`, real SMS goes **only** to numbers in `SMS_ALLOWLIST`; with no list nothing real is sent
(`/health` shows `"sms":"demo-blocked"`). Anything not sent for real is recorded and logged as before.

`/health` shows `sms`: `mock` (no credentials), `demo-blocked`, `live`, or `live (allow-list of N)`.

## How it works
1. The API writes the message row **inside** the transaction (status `QUEUED`). Nothing leaves before the commit.
2. The worker claims due rows (`FOR UPDATE SKIP LOCKED`, a 60-second claim so a crashed worker loses nothing), sends one
   request per message, and marks it `SENT` (with the credits charged).
3. A refusal retries after 3, 10, 30 and 60 seconds; the fifth failure is final (`FAILED`, with the gateway's reason and
   never the text). The message log shows Sending, Sent, Failed or Not sent.
4. The family sign-in code is sent straight after its transaction commits and is never stored (the log keeps `******`).
5. EgoSMS answers HTTP 200 even when it refuses, so only `Status: "OK"` counts as sent.

Not built yet: delivery receipts (EgoSMS follow-up codes), inbound `ACK` replies, quiet hours, a credit-balance check.

## Try it with your own phone (demo)
1. Set the credentials and `SMS_ALLOWLIST=<your number>`, with `RUN_WORKER=true`.
2. Register a mother with **your number as a next of kin** (tick SMS consent), then refer her: the "referred" text arrives.
3. Or invite yourself as staff with your number and add yourself to Nakasero's escalation chain: the alert arrives when it fires.

## Visit reminders
The worker checks every minute (`REMINDER_POLL_MS`). For each scheduled ANC or postnatal visit: one text to the mother and, if they
agreed and she shares reminders, her next of kin **the day before or two days before**; one to her only **on the morning**; and one
to each **after a missed visit** (within 7 days). Nothing between 20:00 and 07:00 Kampala time. Each text is unique per visit,
kind and person, so a restart never repeats one. Postnatal visits also need her follow-up consent.

Reminders are **on by default** outside demo environments. In a demo environment (synthetic mothers) they are off unless you set
`REMINDERS_ENABLED=true`; texts still reach only the `SMS_ALLOWLIST` numbers, the rest are recorded as logged.

## Texts sent by hand
On a mother's page, **Messages**, a nurse or doctor at her facility picks who (her or a next of kin who agreed to SMS) and what to say.
The server refuses medical words, so nothing about her health can be sent. At most 10 a day per mother.

## Texting everyone
On the **Mothers** list, **Text all mothers** opens a box: tap an idea or type up to 140 characters, see exactly what a mother will read, see how many mothers it reaches (those with a phone who agreed to texts), then confirm. Medical words are caught as you type and refused by the server. Mothers who did not agree get nothing and no record. Three a day per facility. The audit log keeps the number of mothers, never the words. In a demo environment only numbers on `SMS_ALLOWLIST` receive a real text; the rest are recorded in each mother's Messages tab.
