/**
 * Contract tests for the real API (CLAUDE.md: every route's real response must pass assertContract).
 * Runs the compiled app (dist/) against TEST_DATABASE_URL, which this test WIPES and re-seeds.
 * Skips, without failing, when TEST_DATABASE_URL is not set or the database is unreachable (CI).
 *
 *   pnpm --filter @mama-care/api test
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

// Load apps/api/.env for the secrets and TEST_DATABASE_URL (never committed).
const envFile = path.join(__dirname, '..', '.env');
if (fs.existsSync(envFile)) {
  for (const line of fs.readFileSync(envFile, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2];
  }
}
const TEST_DB = process.env.TEST_DATABASE_URL;
if (TEST_DB) process.env.DATABASE_URL = TEST_DB; // never touch the dev database
process.env.ESCALATION_POLL_MS = '3600000'; // the test drives the worker clock itself
process.env.DEMO_RESET_ENABLED = 'true';
process.env.JWT_SECRET ??= 'test-secret-test-secret-test-secret-test-secret';
process.env.PAYLOAD_KEY_HEX ??= '0'.repeat(64);

const { assertContract, referralStreamEvent } = require('@mama-care/shared');
const { uuidv7 } = require('uuidv7');

let app, base, prisma, workerCtx, worker, skipReason;

before(async () => {
  if (!TEST_DB) return void (skipReason = 'TEST_DATABASE_URL not set');
  const { PrismaClient } = require('@prisma/client');
  prisma = new PrismaClient();
  try {
    await prisma.$queryRaw`SELECT 1`;
  } catch (e) {
    return void (skipReason = `test database unreachable: ${e.message.split('\n')[0]}`);
  }
  require('reflect-metadata');
  const { NestFactory } = require('@nestjs/core');
  const { AppModule } = require('../dist/app.module');
  const { WorkerModule } = require('../dist/worker.module');
  const { EscalationWorker } = require('../dist/escalation/escalation.worker');
  const { seedDemo } = require('../dist/demo/seed');
  await seedDemo(prisma);
  app = await NestFactory.create(AppModule, { logger: ['error'] });
  await app.listen(0);
  base = `http://127.0.0.1:${app.getHttpServer().address().port}`;
  workerCtx = await NestFactory.createApplicationContext(WorkerModule, { logger: ['error'] });
  worker = workerCtx.get(EscalationWorker);
});

after(async () => {
  await workerCtx?.close();
  await app?.close();
  await prisma?.$disconnect();
});

async function call(method, route, token, body) {
  const res = await fetch(base + route, {
    method,
    headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : undefined };
}

async function login(identifier) {
  const req = { identifier, passphrase: 'mamacare-demo' };
  assertContract('POST /auth/login', 'request', req);
  const r = await call('POST', '/auth/login', undefined, req);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assertContract('POST /auth/login', 'response', r.body);
  return r.body;
}

const now = () => new Date().toISOString();

/** Reads `event: referral` frames from the SSE stream until one is for `id`, then disconnects. */
async function readStreamEvent(token, id) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 10_000);
  try {
    const res = await fetch(`${base}/referrals/stream`, { headers: { authorization: `Bearer ${token}` }, signal: ctrl.signal });
    assert.equal(res.status, 200);
    assert.match(res.headers.get('content-type') ?? '', /text\/event-stream/);
    const decoder = new TextDecoder();
    let buf = '';
    for await (const chunk of res.body) {
      buf += decoder.decode(chunk, { stream: true });
      let i;
      while ((i = buf.indexOf('\n\n')) >= 0) {
        const frame = buf.slice(0, i);
        buf = buf.slice(i + 2);
        const type = frame.match(/^event: (.*)$/m)?.[1];
        const data = frame.match(/^data: (.*)$/m)?.[1];
        if (type === 'referral' && data) {
          const e = JSON.parse(data);
          if (e.id === id) return e;
        }
      }
    }
    throw new Error('stream ended without the referral');
  } finally {
    clearTimeout(timer);
    ctrl.abort();
  }
}

test('contract: the full demo path against the real API', async (t) => {
  if (skipReason) return t.skip(skipReason);

  // ---- access ----
  const bad = await call('POST', '/auth/login', undefined, { identifier: 'KAM-001', passphrase: 'wrong-passphrase' });
  assert.equal(bad.status, 401);
  assert.equal(bad.body.error.code, 'UNAUTHENTICATED');
  assert.equal((await call('GET', '/mothers')).status, 401, 'no token, no data');

  const prossy = await login('KAM-001');
  const okello = await login('NAK-001');
  const admin = await login('ADM-001');
  const me = await call('GET', '/me', prossy.accessToken);
  assertContract('GET /me', 'response', me.body);
  const kam = me.body.memberships[0].facilityId;

  // ---- mothers ----
  const list = await call('GET', '/mothers', prossy.accessToken);
  assert.equal(list.status, 200);
  assertContract('GET /mothers', 'response', list.body);
  assert.equal(list.body.length, 38);
  const harriet = list.body.find((m) => m.name === 'Nakato Harriet');
  assert.equal(harriet.dueStatus, 'DUE');
  assert.equal((await call('GET', '/mothers', okello.accessToken)).body.length, 0, 'receiving facility cannot list the sender\'s mothers');

  const home = await call('GET', '/home/summary', prossy.accessToken);
  assertContract('GET /home/summary', 'response', home.body);

  // ANC contact: observations only; the server computes the flags.
  const visit = {
    id: uuidv7(), idemKey: `visit-${uuidv7()}`, clientTime: now(),
    observations: [
      { code: 'BP_SYSTOLIC', value: 124, unit: 'mmHg', resultStatus: 'RECORDED' },
      { code: 'BP_DIASTOLIC', value: 78, unit: 'mmHg', resultStatus: 'RECORDED' },
      { code: 'HB', resultStatus: 'NOT_PERFORMED' },
    ],
  };
  assertContract('POST /mothers/:id/visits', 'request', visit);
  const v = await call('POST', `/mothers/${harriet.id}/visits`, prossy.accessToken, visit);
  assert.equal(v.status, 200, JSON.stringify(v.body));
  assertContract('POST /mothers/:id/visits', 'response', v.body);
  assert.deepEqual(v.body.latestHb, { value: null, status: 'NOT_PERFORMED' });
  const hbFlag = v.body.flags.find((f) => f.ruleCode === 'MISSING_HB');
  assert.ok(hbFlag && hbFlag.kind === 'UNRESOLVED', 'missing Hb is an UNRESOLVED flag, never silence');
  assert.equal((await call('POST', `/mothers/${harriet.id}/visits`, prossy.accessToken, visit)).body.anc, v.body.anc, 'replay is idempotent');
  const spoof = await call('POST', `/mothers/${harriet.id}/visits`, prossy.accessToken, { ...visit, idemKey: 'other-key-1', flags: [] });
  assert.equal(spoof.status, 400, 'client-sent flags are rejected');
  assert.equal(spoof.body.error.code, 'VALIDATION');

  const flag = await call('GET', `/flags/${hbFlag.id}`, prossy.accessToken);
  assertContract('GET /flags/:id', 'response', flag.body);
  const flagAck = await call('POST', `/flags/${hbFlag.id}/acknowledge`, prossy.accessToken, {});
  assertContract('POST /flags/:id/acknowledge', 'response', flagAck.body);
  assert.equal(flagAck.body.status, 'ACKNOWLEDGED');
  assert.equal(flagAck.body.acknowledgedBy, 'Prossy Namugga');

  assertContract('GET /mothers/:id/timeline', 'response', (await call('GET', `/mothers/${harriet.id}/timeline`, prossy.accessToken)).body);

  // ---- referral and escalation ----
  const nak = (await call('GET', '/me', okello.accessToken)).body.memberships[0].facilityId;
  const ref = {
    id: uuidv7(), idemKey: `ref-${uuidv7()}`, motherId: harriet.id, fromFacilityId: kam, toFacilityId: nak,
    reason: 'Hb not performed; pale, breathless', urgency: 'URGENT', createdAt: now(),
  };
  assertContract('POST /referrals', 'request', ref);
  const created = await call('POST', '/referrals', prossy.accessToken, ref);
  assert.equal(created.status, 200, JSON.stringify(created.body));
  assertContract('POST /referrals', 'response', created.body);
  assert.equal(created.body.state, 'DISPATCHED');
  assert.equal((await call('POST', '/referrals', prossy.accessToken, ref)).body.id, ref.id, 'replayed referral returns the earlier answer');

  // Live stream (SSE): the receiving desk gets the referral as a contract-shaped event.
  assert.equal((await fetch(`${base}/referrals/stream`)).status, 401, 'stream needs a token');
  const streamed = await readStreamEvent(okello.accessToken, ref.id);
  referralStreamEvent.parse(streamed);
  assert.equal(streamed.state, 'DISPATCHED');

  const t0 = new Date(created.body.dispatchedAt).getTime();
  await worker.tick(new Date(t0 + 1_000));
  await worker.tick(new Date(t0 + 16_000));
  await worker.tick(new Date(t0 + 31_000));
  const desk = await call('GET', '/referrals?direction=in', okello.accessToken);
  assertContract('GET /referrals', 'response', desk.body);
  const row = desk.body.find((r) => r.id === ref.id);
  assert.equal(row.state, 'ESCALATING');
  assert.equal(row.level, 3, 'L1 at 0 s, L2 at 15 s, L3 at 30 s');
  assert.equal(row.motherName, 'Nakato Harriet');

  const detail = await call('GET', `/referrals/${ref.id}`, okello.accessToken);
  assertContract('GET /referrals/:id', 'response', detail.body);
  assert.equal(detail.body.payload.mother.code, harriet.code);
  assert.equal(detail.body.payload.sentBy, 'Prossy Namugga');

  const alerts = await prisma.notification.findMany({ where: { referralId: ref.id, recipientLabel: 'Receiving desk' } });
  assert.equal(alerts.length, 6, 'three levels x push + SMS');
  for (const a of alerts) assert.ok(!a.body.includes('Harriet') && !/hb|haemoglobin/i.test(a.body), 'no patient detail in alerts');

  assert.equal((await call('POST', `/referrals/${ref.id}/acknowledge`, prossy.accessToken, {})).status, 403, 'sender cannot acknowledge');
  const ack = await call('POST', `/referrals/${ref.id}/acknowledge`, okello.accessToken, {});
  assertContract('POST /referrals/:id/acknowledge', 'response', ack.body);
  assert.equal(ack.body.state, 'ACKNOWLEDGED');
  assert.equal(ack.body.acknowledgedBy, 'Dr. Okello');
  assert.equal(ack.body.nextDueAt, null);
  assert.equal((await call('POST', `/referrals/${ref.id}/acknowledge`, okello.accessToken, {})).status, 200, 'repeat acknowledge is a no-op');
  assert.equal(await worker.tick(new Date(t0 + 60_000)), 0, 'acknowledgement cancelled the remaining steps');

  const arrived = await call('POST', `/referrals/${ref.id}/arrive`, okello.accessToken);
  assertContract('POST /referrals/:id/arrive', 'response', arrived.body);
  const close = { outcome: 'CLOSED', result: 'Admitted', note: 'Transfused' };
  assertContract('POST /referrals/:id/close', 'request', close);
  const closed = await call('POST', `/referrals/${ref.id}/close`, okello.accessToken, close);
  assertContract('POST /referrals/:id/close', 'response', closed.body);
  assert.equal(closed.body.state, 'CLOSED');
  assert.equal((await call('POST', `/referrals/${ref.id}/acknowledge`, okello.accessToken, {})).status, 409);

  const messages = await call('GET', `/mothers/${harriet.id}/messages`, prossy.accessToken);
  assertContract('GET /mothers/:id/messages', 'response', messages.body);
  assert.ok(messages.body.some((m) => m.to === 'Next of kin'), 'next of kin told about the referral');

  // ---- late result, registration, delivery ----
  const hb = { id: uuidv7(), idemKey: `hb-${uuidv7()}`, code: 'HB', value: 10.8, unit: 'g/dL', clientTime: now() };
  const late = await call('POST', `/mothers/${harriet.id}/observations`, prossy.accessToken, hb);
  assertContract('POST /mothers/:id/observations', 'response', late.body);
  assert.ok(!late.body.flags.some((f) => f.ruleCode === 'MISSING_HB'), 'recorded Hb resolves MISSING_HB');

  const reg = {
    id: uuidv7(), idemKey: `reg-${uuidv7()}`, facilityId: kam, name: 'Test Mother Synthetic', estimatedAge: 24,
    village: 'Bukoto', languageCode: 'en', lmp: new Date(Date.now() - 100 * 864e5).toISOString().slice(0, 10),
    gravida: 2, parity: 1, riskFactors: ['PREVIOUS_CAESAREAN'],
    consent: { smsMother: false, shareWithKin: true, postnatalFollowUp: true, readAloud: true, recordedBy: 'Prossy' },
    nextOfKin: [{ name: 'Partner', phone: '+256780009991', relationship: 'Spouse' }, { name: 'Sister', phone: '+256780009992', relationship: 'Sister' }],
    clientTime: now(),
  };
  assertContract('POST /mothers', 'request', reg);
  const registered = await call('POST', '/mothers', prossy.accessToken, reg);
  assert.equal(registered.status, 200, JSON.stringify(registered.body));
  assertContract('POST /mothers', 'response', registered.body);
  assert.equal(registered.body.code, 'M-0039');
  assert.ok(registered.body.flags.some((f) => f.ruleCode === 'PREV_CAESAREAN'));
  const minor = await call('POST', '/mothers', prossy.accessToken, { ...reg, id: uuidv7(), idemKey: `reg-${uuidv7()}`, estimatedAge: 16 });
  assert.equal(minor.status, 422, 'under 18 needs a guardian');

  const del = {
    id: uuidv7(), idemKey: `del-${uuidv7()}`, deliveredAt: now(), place: 'Kamwokya HC III', mode: 'SVD',
    babyWeightKg: 3.1, babyOutcome: 'LIVE_BIRTH', motherOutcome: 'STABLE', clientTime: now(),
  };
  const delivered = await call('POST', `/mothers/${registered.body.id}/delivery`, prossy.accessToken, del);
  assertContract('POST /mothers/:id/delivery', 'response', delivered.body);
  assert.equal(delivered.body.delivered.mode, 'SVD');

  // ---- admin ----
  assert.equal((await call('GET', '/admin/dashboard', prossy.accessToken)).status, 403, 'admin routes need ADMIN');
  const dash = await call('GET', '/admin/dashboard', admin.accessToken);
  assertContract('GET /admin/dashboard', 'response', dash.body);
  assert.equal(dash.body.ackUnder60s.count, 1);
  assertContract('GET /admin/users', 'response', (await call('GET', '/admin/users', admin.accessToken)).body);
  const invite = { name: 'New Midwife', phone: '+256700100077', facilityId: kam, role: 'NURSING' };
  const invited = await call('POST', '/admin/users', admin.accessToken, invite);
  assertContract('POST /admin/users', 'response', invited.body);
  assert.equal(invited.body.status, 'INVITED');
  const chain = await call('GET', `/admin/chains/${nak}/URGENT`, admin.accessToken);
  assertContract('GET /admin/chains/:facilityId/:type', 'response', chain.body);
  const edited = { ...chain.body, repeatEverySeconds: 90 };
  const saved = await call('PUT', `/admin/chains/${nak}/URGENT`, admin.accessToken, edited);
  assertContract('PUT /admin/chains/:facilityId/:type', 'response', saved.body);
  assert.equal(saved.body.repeatEverySeconds, 90);
  const audit = await call('GET', '/admin/audit', admin.accessToken);
  assertContract('GET /admin/audit', 'response', audit.body);
  assert.ok(audit.body.some((a) => a.action === 'referral.acknowledged'));

  const logout = await call('POST', '/auth/logout', prossy.accessToken);
  assertContract('POST /auth/logout', 'response', logout.body);
  const reset = await call('POST', '/admin/demo/reset', admin.accessToken);
  assertContract('POST /admin/demo/reset', 'response', reset.body);
});
