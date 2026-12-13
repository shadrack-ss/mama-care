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
if (TEST_DB) process.env.DATABASE_URL = process.env.DIRECT_URL = TEST_DB; // never touch the dev database
process.env.ESCALATION_POLL_MS = '3600000'; // the test drives the worker clock itself
process.env.DEMO_RESET_ENABLED = 'true';
process.env.FAMILY_DEMO_CODES = 'true';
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

test('contract: family access (mother and next of kin)', async (t) => {
  if (skipReason) return t.skip(skipReason);
  const MOTHER_PHONE = '+256 700 000 013';
  const KIN_PHONE = '0780 000 013';
  const wrong = (c) => (c === '000000' ? '111111' : '000000');

  // Demo accounts: public, listed only because FAMILY_DEMO_CODES=true here, and every one can sign in.
  const demo = await call('GET', '/family/demo-accounts');
  assert.equal(demo.status, 200, JSON.stringify(demo.body));
  assertContract('GET /family/demo-accounts', 'response', demo.body);
  assert.ok(demo.body.some((a) => a.role === 'MOTHER') && demo.body.some((a) => a.role === 'KIN'));
  const own = (p) => ['700000013', '780000013', '770001001'].some((d) => p.replace(/\D/g, '').endsWith(d)); // used by the checks below
  for (const a of demo.body.filter((x) => !own(x.phone)).slice(0, 5)) {
    const r = await call('POST', '/family/request-code', undefined, { phone: a.phone });
    assert.ok(r.body.demoCode, `${a.role} ${a.phone} can sign in`);
  }

  async function signIn(phone, role) {
    const req = { phone };
    assertContract('POST /family/request-code', 'request', req);
    const r = await call('POST', '/family/request-code', undefined, req);
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assertContract('POST /family/request-code', 'response', r.body);
    assert.ok(r.body.demoCode, 'demo environment returns the code');
    const v = await call('POST', '/family/verify', undefined, { phone, code: r.body.demoCode });
    assert.equal(v.status, 200, JSON.stringify(v.body));
    assertContract('POST /family/verify', 'response', v.body);
    assert.equal(v.body.role, role);
    const again = await call('POST', '/family/verify', undefined, { phone, code: r.body.demoCode });
    assert.equal(again.status, 401, 'a code works once');
    return v.body;
  }

  // Unknown numbers get the same answer and no code.
  const unknown = await call('POST', '/family/request-code', undefined, { phone: '+256 799 999 999' });
  assert.deepEqual(unknown.body, { ok: true });

  // Five wrong guesses burn the code.
  const amina = await call('POST', '/family/request-code', undefined, { phone: '+256770001001' });
  for (let i = 0; i < 5; i++) {
    assert.equal((await call('POST', '/family/verify', undefined, { phone: '+256770001001', code: wrong(amina.body.demoCode) })).status, 401);
  }
  assert.equal((await call('POST', '/family/verify', undefined, { phone: '+256770001001', code: amina.body.demoCode })).status, 401, 'locked after 5 tries');

  const mum = await signIn(MOTHER_PHONE, 'MOTHER');
  assert.equal(mum.viewerName, 'Nakato Harriet');
  const kin = await signIn(KIN_PHONE, 'KIN');
  assert.equal(kin.viewerName, 'Moses Nakato');

  // Family and staff tokens are not interchangeable.
  const prossy = await login('KAM-001');
  assert.equal((await call('GET', '/mothers', mum.accessToken)).status, 401, 'family token cannot read staff routes');
  assert.equal((await call('GET', '/family/me', prossy.accessToken)).status, 401, 'staff token cannot read family routes');
  assert.equal((await call('GET', '/family/me')).status, 401);

  // The sign-in code is never written to the message log staff can read.
  const harriet = (await call('GET', '/mothers', prossy.accessToken)).body.find((m) => m.name === 'Nakato Harriet');
  const log = (await call('GET', `/mothers/${harriet.id}/messages`, prossy.accessToken)).body;
  const codeMsgs = log.filter((m) => m.text.startsWith('MamaCare sign-in code'));
  assert.ok(codeMsgs.length >= 1 && codeMsgs.every((m) => m.text.includes('******') && !/\d{6}/.test(m.text)));

  // A referral, so the family view has something to share.
  const okello = await login('NAK-001');
  const kam = (await call('GET', '/me', prossy.accessToken)).body.memberships[0].facilityId;
  const nak = (await call('GET', '/me', okello.accessToken)).body.memberships[0].facilityId;
  const ref = await call('POST', '/referrals', prossy.accessToken, {
    id: uuidv7(), idemKey: `ref-${uuidv7()}`, motherId: harriet.id, fromFacilityId: kam, toFacilityId: nak,
    reason: 'Hb not performed; pale, breathless', urgency: 'URGENT', createdAt: now(),
  });
  assert.equal(ref.status, 200, JSON.stringify(ref.body));

  // The mother's view: her history, a plain reason, never the clinician's words.
  const mine = await call('GET', '/family/me', mum.accessToken);
  assert.equal(mine.status, 200, JSON.stringify(mine.body));
  assertContract('GET /family/me', 'response', mine.body);
  assert.equal(mine.body.role, 'MOTHER');
  assert.ok(mine.body.contacts.length >= 1, 'the mother sees her ANC history');
  assert.equal(mine.body.referral.plainReason, 'Your blood count needs checking at a bigger facility.');
  assert.ok(mine.body.referral.times.sentAt);
  assert.equal(mine.body.kinName, 'Moses Nakato');
  assert.deepEqual(mine.body.sharing, { referral: true, facility: true, urgency: true, instructions: true, reminders: true });
  assert.ok(!JSON.stringify(mine.body).includes('breathless'), 'raw clinical text never reaches the family view');

  // The next of kin: only what she shares; never history, reasons, results or her settings.
  const theirs = await call('GET', '/family/me', kin.accessToken);
  assertContract('GET /family/me', 'response', theirs.body);
  const k = theirs.body;
  assert.equal(k.role, 'KIN');
  assert.deepEqual(Object.keys(k.mother), ['name']);
  assert.deepEqual(k.contacts, []);
  assert.equal(k.sharing, undefined);
  assert.equal(k.clinic, undefined);
  assert.equal(k.referral.plainReason, undefined);
  assert.equal(k.referral.times, undefined);
  assert.ok(k.referral.facility, 'facility shared by default');
  const kinText = JSON.stringify(k);
  for (const banned of ['breathless', 'blood count', '"hb"', 'NOT_PERFORMED', 'Hb']) assert.ok(!kinText.includes(banned), `kin view leaks ${banned}`);

  // She narrows what is shared; the next of kin sees less at once.
  const narrow = { referral: true, facility: false, urgency: false, instructions: true, reminders: false };
  assertContract('PUT /family/sharing', 'request', narrow);
  const set = await call('PUT', '/family/sharing', mum.accessToken, narrow);
  assert.equal(set.status, 200, JSON.stringify(set.body));
  assertContract('PUT /family/sharing', 'response', set.body);
  assert.deepEqual(set.body.sharing, narrow);
  const k2 = (await call('GET', '/family/me', kin.accessToken)).body;
  assert.equal(k2.referral.facility, undefined);
  assert.equal(k2.referral.urgency, undefined);
  assert.ok(k2.referral.instructions);
  assert.equal(k2.nextContact, null);
  assert.ok(k2.messages.every((m) => m.kind !== 'REMINDER' && !m.urgent));
  await call('PUT', '/family/sharing', mum.accessToken, { ...narrow, referral: false });
  const k3 = (await call('GET', '/family/me', kin.accessToken)).body;
  assert.equal(k3.referral, null);
  assert.deepEqual(k3.messages, []);

  // Only the mother may change sharing, check in or ask for help.
  const report = { id: uuidv7(), idemKey: `rep-${uuidv7()}`, kind: 'SYMPTOM', recovery: ['Wound checked'], answers: [{ question: 'Sleeping well?', answer: 'NO' }], symptoms: ['Headache'], clientTime: now() };
  const help = { id: uuidv7(), idemKey: `help-${uuidv7()}`, clientTime: now() };
  assert.equal((await call('PUT', '/family/sharing', kin.accessToken, narrow)).status, 403);
  assert.equal((await call('POST', '/family/reports', kin.accessToken, report)).status, 403);
  assert.equal((await call('POST', '/family/help', kin.accessToken, help)).status, 403);

  // A symptom means "go now"; the report is self-reported and never a clinical observation.
  const obsBefore = await prisma.observation.count();
  assertContract('POST /family/reports', 'request', report);
  const rep = await call('POST', '/family/reports', mum.accessToken, report);
  assert.equal(rep.status, 200, JSON.stringify(rep.body));
  assertContract('POST /family/reports', 'response', rep.body);
  assert.equal(rep.body.seekCareNow, true);
  assert.deepEqual((await call('POST', '/family/reports', mum.accessToken, report)).body, rep.body, 'replay is idempotent');
  const calm = await call('POST', '/family/reports', mum.accessToken, { ...report, id: uuidv7(), idemKey: `rep-${uuidv7()}`, kind: 'MOOD', symptoms: [] });
  assert.equal(calm.body.seekCareNow, false);
  assert.equal(await prisma.observation.count(), obsBefore, 'self-reports never become observations');
  assert.equal(await prisma.selfReport.count({ where: { motherId: harriet.id } }), 2);

  // Help: the clinic is always told; her next of kin with SMS consent; no patient detail in any message.
  assertContract('POST /family/help', 'request', help);
  const h = await call('POST', '/family/help', mum.accessToken, help);
  assert.equal(h.status, 200, JSON.stringify(h.body));
  assertContract('POST /family/help', 'response', h.body);
  assert.ok(h.body.told[0].includes('Kamwokya'));
  assert.ok(h.body.told.includes('Moses Nakato'));
  assert.deepEqual((await call('POST', '/family/help', mum.accessToken, help)).body, h.body, 'replay is idempotent');
  const helpMsgs = await prisma.notification.findMany({ where: { templateCode: { startsWith: 'FAMILY_HELP' } } });
  assert.ok(helpMsgs.some((n) => n.channel === 'PUSH') && helpMsgs.some((n) => n.channel === 'SMS'));
  assert.ok(helpMsgs.every((n) => !n.body.includes('Harriet') && !n.body.includes('Nakato')), 'no names in help messages');
  assert.equal(helpMsgs.filter((n) => n.channel === 'SMS').length, new Set(helpMsgs.filter((n) => n.channel === 'SMS').map((n) => n.idemKey)).size);
});

test('contract: mother IDs, ANC tests and cross-facility lookup (v2.4)', async (t) => {
  if (skipReason) return t.skip(skipReason);
  const prossy = await login('KAM-001');
  const okello = await login('NAK-001');
  const admin = await login('ADM-001');
  const kam = (await call('GET', '/me', prossy.accessToken)).body.memberships[0].facilityId;
  const nak = (await call('GET', '/me', okello.accessToken)).body.memberships[0].facilityId;

  // Every mother has a Mama Care ID; her own facility sees every result, HIV included.
  const list = (await call('GET', '/mothers', prossy.accessToken)).body;
  assertContract('GET /mothers', 'response', list);
  assert.ok(list.every((m) => /^MC-[0-9A-F]{4}-[0-9A-F]{4}$/.test(m.careId)), 'every mother has a care ID');
  assert.equal(new Set(list.map((m) => m.careId)).size, list.length, 'care IDs are unique');
  const harriet = list.find((m) => m.name === 'Nakato Harriet');
  assert.equal(harriet.nationalId, 'DEMO-NIN-0001');
  assert.ok(harriet.latestResults.some((r) => r.code === 'HIV' && r.qualitative === 'NEGATIVE'));

  // New tests at a visit: qualitative answers for HIV, syphilis and urine protein; numbers for the rest.
  const visit = {
    id: uuidv7(), idemKey: `visit-${uuidv7()}`, clientTime: now(),
    observations: [
      { code: 'BP_SYSTOLIC', value: 118, resultStatus: 'RECORDED' },
      { code: 'BP_DIASTOLIC', value: 74, resultStatus: 'RECORDED' },
      { code: 'HB', value: 11.6, resultStatus: 'RECORDED' },
      { code: 'URINE_PROTEIN', qualitative: 'TRACE', resultStatus: 'RECORDED' },
      { code: 'SYPHILIS', resultStatus: 'PENDING' },
      { code: 'BLOOD_GLUCOSE', value: 5.1, resultStatus: 'RECORDED' },
      { code: 'FETAL_HEART_RATE', value: 142, resultStatus: 'RECORDED' },
      { code: 'TETANUS_DOSE', value: 2, resultStatus: 'RECORDED' },
    ],
  };
  assertContract('POST /mothers/:id/visits', 'request', visit);
  const v = await call('POST', `/mothers/${harriet.id}/visits`, prossy.accessToken, visit);
  assert.equal(v.status, 200, JSON.stringify(v.body));
  assertContract('POST /mothers/:id/visits', 'response', v.body);
  const result = (code) => v.body.latestResults.find((r) => r.code === code);
  assert.deepEqual([result('URINE_PROTEIN').qualitative, result('URINE_PROTEIN').value], ['TRACE', null]);
  assert.deepEqual([result('FETAL_HEART_RATE').value, result('FETAL_HEART_RATE').unit], [142, 'bpm']);
  assert.equal(result('TETANUS_DOSE').value, 2);
  assert.equal(result('SYPHILIS').qualitative, 'NEGATIVE', 'a recorded result beats a later pending one');

  // Wrong kinds of result are rejected before they reach the database.
  for (const bad of [
    { code: 'HIV', value: 1, resultStatus: 'RECORDED' },
    { code: 'URINE_PROTEIN', qualitative: 'POSITIVE', resultStatus: 'RECORDED' },
    { code: 'FETAL_HEART_RATE', qualitative: 'NEGATIVE', resultStatus: 'RECORDED' },
    { code: 'HIV', qualitative: 'NEGATIVE', resultStatus: 'PENDING' },
    { code: 'MALARIA_RDT', value: 1, resultStatus: 'RECORDED' },
  ]) {
    const r = await call('POST', `/mothers/${harriet.id}/visits`, prossy.accessToken, { ...visit, idemKey: `bad-${uuidv7()}`, id: uuidv7(), observations: [bad] });
    assert.equal(r.status, 400, `rejects ${JSON.stringify(bad)}`);
  }

  // A lab result that comes back later.
  const late = { id: uuidv7(), idemKey: `obs-${uuidv7()}`, code: 'HIV', qualitative: 'NEGATIVE', clientTime: now() };
  assertContract('POST /mothers/:id/observations', 'request', late);
  const lr = await call('POST', `/mothers/${harriet.id}/observations`, prossy.accessToken, late);
  assert.equal(lr.status, 200, JSON.stringify(lr.body));
  assertContract('POST /mothers/:id/observations', 'response', lr.body);

  // Registration takes optional identifiers and assigns a care ID.
  const reg = {
    id: uuidv7(), idemKey: `reg-${uuidv7()}`, facilityId: kam, name: 'Test Mother Lookup', estimatedAge: 26, village: 'Bukoto',
    phone: '+256700009999', languageCode: 'en', lmp: '2026-09-01', gravida: 1, parity: 0, riskFactors: [],
    nationalId: 'DEMO-NIN-9999', ancCardNo: 'KAM-ANC-9999',
    consent: { smsMother: true, shareWithKin: true, postnatalFollowUp: true, readAloud: false, recordedBy: 'Prossy Namugga' },
    nextOfKin: [{ name: 'Kin One', phone: '+256780009998', relationship: 'Spouse' }, { name: 'Kin Two', phone: '+256780009997', relationship: 'Sister' }],
    clientTime: now(),
  };
  assertContract('POST /mothers', 'request', reg);
  const created = await call('POST', '/mothers', prossy.accessToken, reg);
  assert.equal(created.status, 200, JSON.stringify(created.body));
  assert.match(created.body.careId, /^MC-[0-9A-F]{4}-[0-9A-F]{4}$/);
  assert.deepEqual([created.body.nationalId, created.body.ancCardNo], ['DEMO-NIN-9999', 'KAM-ANC-9999']);

  // Another hospital finds her by exact ID: a summary, no sensitive results, and the lookup is logged.
  const lookup = async (token, identifier) => call('POST', '/mothers/lookup', token, { identifier });
  assertContract('POST /mothers/lookup', 'request', { identifier: harriet.careId });
  const found = await lookup(okello.accessToken, harriet.careId.toLowerCase());
  assert.equal(found.status, 200, JSON.stringify(found.body));
  assertContract('POST /mothers/lookup', 'response', found.body);
  assert.equal(found.body.length, 1);
  const s = found.body[0];
  assert.equal(s.motherId, harriet.id);
  assert.ok(s.facilityName.includes('Kamwokya'));
  assert.ok(s.results.some((r) => r.code === 'FETAL_HEART_RATE'));
  assert.ok(!s.results.some((r) => r.code === 'HIV' || r.code === 'SYPHILIS'), 'no sensitive results in a lookup');
  assert.ok(!/HIV|SYPHILIS/.test(JSON.stringify(s)));
  assert.equal(s.contacts, undefined, 'no visit history in a lookup');
  assert.equal((await lookup(okello.accessToken, 'DEMO-NIN-0001')).body[0].motherId, harriet.id, 'national ID works too');
  assert.deepEqual((await lookup(okello.accessToken, 'MC-0000-0000')).body, []);
  assert.deepEqual((await lookup(okello.accessToken, 'Nakato')).body, [], 'names are not searchable, only exact IDs');
  assert.equal((await lookup(undefined, harriet.careId)).status, 401);
  const adminOnly = (await call('GET', '/me', admin.accessToken)).body.memberships.every((m) => m.role === 'ADMIN');
  if (adminOnly) assert.equal((await lookup(admin.accessToken, harriet.careId)).status, 403, 'admins without a care role cannot look up');
  const audit = await prisma.auditEntry.findMany({ where: { action: 'mother.lookup' } });
  assert.ok(audit.length >= 4);
  assert.ok(audit.every((a) => !JSON.stringify(a.detail).includes('DEMO-NIN') && !JSON.stringify(a.detail).includes(harriet.careId)), 'the identifier itself is never logged');

  // The receiving clinician gets every result, HIV included, inside the encrypted handover.
  const ref = await call('POST', '/referrals', prossy.accessToken, {
    id: uuidv7(), idemKey: `ref-${uuidv7()}`, motherId: harriet.id, fromFacilityId: kam, toFacilityId: nak,
    reason: 'Review', urgency: 'URGENT', createdAt: now(),
  });
  assert.equal(ref.status, 200, JSON.stringify(ref.body));
  const detail = await call('GET', `/referrals/${ref.body.id}`, okello.accessToken);
  assertContract('GET /referrals/:id', 'response', detail.body);
  assert.equal(detail.body.payload.mother.careId, harriet.careId);
  assert.ok(detail.body.payload.results.some((r) => r.code === 'HIV'), 'the receiving clinician sees HIV status');

  // Never in a message: no alert or SMS mentions a sensitive test.
  const msgs = await prisma.notification.findMany();
  assert.ok(msgs.every((n) => !/hiv|syphilis|positive/i.test(n.body)));
});

test('duplicate scoring: word order, spelling, phone formats', () => {
  const { scoreDuplicate, nameSimilarity, phoneKey } = require('../dist/mothers/duplicates');
  assert.equal(nameSimilarity('Harriet Nakato', 'Nakato Harriet'), 1, 'word order does not matter');
  assert.ok(nameSimilarity('Nakatto Harriet', 'Nakato Harriet') > 0.9, 'a small misspelling still matches');
  assert.ok(nameSimilarity('Agnes Nakitto', 'Nakato Harriet') < 0.75, 'a different person does not');
  assert.equal(phoneKey('0700 000 013'), phoneKey('+256 700 000 013'), 'local and international formats are one number');
  const her = { name: 'Nakato Harriet', village: 'Bukoto', ageYears: 18, phone: '+256700000013' };
  assert.equal(scoreDuplicate({ name: 'Harriet Nakato', village: 'bukoto', ageYears: 18, phone: '0700000013' }, her).band, 'STRONG');
  assert.equal(scoreDuplicate({ name: 'Harriet Nakatto', village: 'Bukoto', ageYears: 19 }, her).band, 'POSSIBLE');
  assert.equal(scoreDuplicate({ name: 'Grace Atim', village: 'Bukoto', ageYears: 18 }, her).band, null, 'same village and age alone is not a match');
  assert.equal(scoreDuplicate({ name: 'Nakato Harriet', village: 'Gulu', ageYears: 40 }, her).band, null, 'same name, far older, elsewhere: someone else');
});

test('contract: duplicate check before registering (own facility only, never merges)', async (t) => {
  if (skipReason) return t.skip(skipReason);
  const prossy = await login('KAM-001');
  const okello = await login('NAK-001');

  // Harriet typed the other way round, with her number in local format: a strong match.
  const req = { name: 'Harriet Nakato', village: 'Bukoto', estimatedAge: 18, phone: '0700 000 013' };
  assertContract('POST /mothers/duplicate-check', 'request', req);
  const r = await call('POST', '/mothers/duplicate-check', prossy.accessToken, req);
  assert.equal(r.status, 200);
  assertContract('POST /mothers/duplicate-check', 'response', r.body);
  assert.equal(r.body[0].name, 'Nakato Harriet');
  assert.equal(r.body[0].band, 'STRONG');
  assert.match(r.body[0].motherCode, /^MC-/);
  assert.equal(r.body[0].phoneEnds, '013');

  // A new name gives no candidates.
  const none = await call('POST', '/mothers/duplicate-check', prossy.accessToken, { name: 'Zawadi Testcase', village: 'Nowhere', estimatedAge: 30 });
  assert.deepEqual(none.body, []);

  // Rule 10: Nakasero staff cannot find a Kamwokya mother by name.
  const other = await call('POST', '/mothers/duplicate-check', okello.accessToken, req);
  assert.deepEqual(other.body, [], 'no name search across facilities');

  // Audited with counts only: the typed name and phone never reach the log.
  const audit = await prisma.auditEntry.findMany({ where: { action: 'mother.duplicate_check' } });
  assert.ok(audit.length >= 3);
  assert.ok(audit.every((a) => !JSON.stringify(a.detail).includes('Harriet') && !JSON.stringify(a.detail).includes('013')));
});

test('contract: invite gives a temporary passphrase, first sign-in must set their own (AUTH-11, AUTH-12)', async (t) => {
  if (skipReason) return t.skip(skipReason);
  const admin = await login('ADM-001');
  const kam = admin.session.memberships.find((m) => m.facilityName.startsWith('Kamwokya'));
  const nurse = await login('KAM-001');

  // Invite: saved, Invited, and the one-time temporary passphrase comes back once.
  const invite = { name: 'Grace Tester', phone: '+256775550999', facilityId: kam.facilityId, role: 'NURSING' };
  assertContract('POST /admin/users', 'request', invite);
  const inv = await call('POST', '/admin/users', admin.accessToken, invite);
  assert.equal(inv.status, 200, JSON.stringify(inv.body));
  assertContract('POST /admin/users', 'response', inv.body);
  assert.equal(inv.body.status, 'INVITED');
  const temp = inv.body.temporaryPassphrase;
  assert.match(temp, /^[A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4}$/);
  const row = await prisma.user.findUnique({ where: { id: inv.body.id } });
  assert.ok(!JSON.stringify(row).includes(temp), 'the temporary passphrase is stored only as a hash');

  // First sign-in with it works but is told to change, and nothing else opens.
  const first = await call('POST', '/auth/login', undefined, { identifier: inv.body.staffId, passphrase: temp });
  assert.equal(first.status, 200, JSON.stringify(first.body));
  assertContract('POST /auth/login', 'response', first.body);
  assert.equal(first.body.mustChangePassphrase, true);
  const tok = first.body.accessToken;
  assert.equal((await call('GET', '/me', tok)).status, 200, 'who am I is allowed');
  for (const [m, p] of [['GET', '/mothers'], ['GET', '/home/summary'], ['GET', '/referrals']]) {
    const r = await call(m, p, tok);
    assert.equal(r.status, 403, `${m} ${p} is refused until a passphrase is set`);
  }
  assert.equal((await call('GET', '/admin/users', tok)).status, 403);

  // Choosing the same passphrase, a short one, or a wrong current one is refused.
  assert.equal((await call('POST', '/auth/passphrase', tok, { currentPassphrase: temp, newPassphrase: temp })).status, 400);
  assert.equal((await call('POST', '/auth/passphrase', tok, { currentPassphrase: temp, newPassphrase: 'short' })).status, 400);
  assert.equal((await call('POST', '/auth/passphrase', tok, { currentPassphrase: 'WRONG-WRONG-WRNG', newPassphrase: 'a-new-passphrase-1' })).status, 401);

  // Setting their own: Active, the old temporary one stops working, everything opens.
  const mine = 'my-own-passphrase-7';
  const set = { currentPassphrase: temp, newPassphrase: mine };
  assertContract('POST /auth/passphrase', 'request', set);
  const ok = await call('POST', '/auth/passphrase', tok, set);
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
  assertContract('POST /auth/passphrase', 'response', ok.body);
  assert.equal((await call('GET', '/mothers', tok)).status, 200, 'the same token works once the passphrase is set');
  assert.equal((await call('POST', '/auth/login', undefined, { identifier: inv.body.staffId, passphrase: temp })).status, 401);
  const again = await call('POST', '/auth/login', undefined, { identifier: inv.body.staffId, passphrase: mine });
  assert.equal(again.status, 200);
  assert.equal(again.body.mustChangePassphrase, undefined);
  const list = await call('GET', '/admin/users', admin.accessToken);
  assert.equal(list.body.find((u) => u.id === inv.body.id).status, 'ACTIVE');

  // Admin reset: a new temporary passphrase, back to Invited, old passphrase dead. Not on yourself; not by a nurse.
  const reset = await call('POST', `/admin/users/${inv.body.id}/reset`, admin.accessToken, {});
  assert.equal(reset.status, 200, JSON.stringify(reset.body));
  assertContract('POST /admin/users/:id/reset', 'response', reset.body);
  assert.equal((await call('POST', '/auth/login', undefined, { identifier: inv.body.staffId, passphrase: mine })).status, 401);
  const relogin = await call('POST', '/auth/login', undefined, { identifier: inv.body.staffId, passphrase: reset.body.temporaryPassphrase });
  assert.equal(relogin.status, 200);
  assert.equal(relogin.body.mustChangePassphrase, true);
  assert.equal((await call('POST', `/admin/users/${admin.session.user.id}/reset`, admin.accessToken, {})).status, 403, 'not your own account');
  assert.equal((await call('POST', `/admin/users/${inv.body.id}/reset`, nurse.accessToken, {})).status, 403, 'a nurse cannot reset');

  // The audit trail records the steps but never a passphrase.
  const audits = await prisma.auditEntry.findMany({ where: { action: { in: ['admin.invite_user', 'auth.passphrase_changed', 'admin.reset_passphrase'] } } });
  assert.ok(audits.length >= 3);
  assert.ok(audits.every((a) => !JSON.stringify(a.detail).includes(temp) && !JSON.stringify(a.detail).includes(mine)));
});

test('contract: the sender can edit the reason and cancel a referral (REF-22)', async (t) => {
  if (skipReason) return t.skip(skipReason);
  const nurse = await login('KAM-001');
  const doctor = await login('NAK-001');
  const from = nurse.session.memberships[0].facilityId;
  const to = doctor.session.memberships[0].facilityId;
  const mothers = await call('GET', '/mothers', nurse.accessToken);
  const make = async (motherIdx) => {
    const req = { id: uuidv7(), idemKey: uuidv7(), motherId: mothers.body[motherIdx].id, fromFacilityId: from, toFacilityId: to, reason: 'Original reason', urgency: 'URGENT', createdAt: now() };
    const r = await call('POST', '/referrals', nurse.accessToken, req);
    assert.equal(r.status, 200, JSON.stringify(r.body));
    return r.body;
  };

  // ---- edit
  const a = await make(0);
  const edit = { reason: 'Raised blood pressure and no haemoglobin result' };
  assertContract('PUT /referrals/:id', 'request', edit);
  const amended = await call('PUT', `/referrals/${a.id}`, nurse.accessToken, edit);
  assert.equal(amended.status, 200, JSON.stringify(amended.body));
  assertContract('PUT /referrals/:id', 'response', amended.body);
  assert.equal(amended.body.reason, edit.reason);
  const detail = await call('GET', `/referrals/${a.id}`, doctor.accessToken);
  assert.equal(detail.body.payload.summary, edit.reason, 'the receiving clinician reads the corrected reason in the payload');
  assert.equal((await call('PUT', `/referrals/${a.id}`, doctor.accessToken, edit)).status, 403, 'the receiving facility cannot edit the sender\'s referral');
  assert.equal((await call('PUT', `/referrals/${a.id}`, nurse.accessToken, { reason: '   ' })).status, 400, 'a blank reason is refused');
  const audit = await prisma.auditEntry.findMany({ where: { action: 'referral.amend', entityId: a.id } });
  assert.equal(audit.length, 1);
  assert.ok(!JSON.stringify(audit[0].detail).includes('blood pressure'), 'the new text is not written to the audit');

  // ---- cancel
  assert.equal((await call('POST', `/referrals/${a.id}/cancel`, doctor.accessToken, {})).status, 403, 'only the sending facility can cancel');
  const cancel = { reason: 'Mother improved, no transfer needed' };
  assertContract('POST /referrals/:id/cancel', 'request', cancel);
  const done = await call('POST', `/referrals/${a.id}/cancel`, nurse.accessToken, cancel);
  assert.equal(done.status, 200, JSON.stringify(done.body));
  assertContract('POST /referrals/:id/cancel', 'response', done.body);
  assert.equal(done.body.state, 'CANCELLED');
  assert.equal(done.body.level, null);
  assert.equal(done.body.nextDueAt, null);
  assert.match(done.body.closedReason, /Cancelled by the sending facility/);
  const open = await prisma.escalationStep.count({ where: { referralId: a.id, firedAt: null, cancelledAt: null } });
  assert.equal(open, 0, 'no escalation step is left to fire');
  assert.equal((await call('POST', `/referrals/${a.id}/cancel`, nurse.accessToken, {})).status, 200, 'cancelling twice is harmless');
  assert.equal((await call('POST', `/referrals/${a.id}/acknowledge`, doctor.accessToken, {})).status, 409, 'a cancelled referral cannot be acknowledged');
  assert.equal((await call('PUT', `/referrals/${a.id}`, nurse.accessToken, edit)).status, 409, 'nor edited');

  // Everyone who was alerted is told to stand down, with facility and code only.
  const told = await prisma.notification.findMany({ where: { referralId: a.id, templateCode: { in: ['REFERRAL_CANCELLED', 'REFERRAL_UPDATED', 'KIN_CANCELLED'] } } });
  assert.ok(told.some((n) => n.templateCode === 'REFERRAL_CANCELLED'), 'the receiving desk is told');
  assert.ok(told.some((n) => n.templateCode === 'REFERRAL_UPDATED'), 'and told about the edit');
  for (const n of told) {
    assert.ok(n.body.includes(a.referenceCode), 'carries the reference code');
    assert.ok(!/improved|blood pressure|haemoglobin/i.test(n.body) && !n.body.includes(a.motherName), `no patient detail in ${n.templateCode}`);
  }

  // ---- after arrival the sender can no longer cancel
  const b = await make(1);
  assert.equal((await call('POST', `/referrals/${b.id}/acknowledge`, doctor.accessToken, {})).status, 200);
  assert.equal((await call('POST', `/referrals/${b.id}/arrive`, doctor.accessToken, {})).status, 200);
  assert.equal((await call('POST', `/referrals/${b.id}/cancel`, nurse.accessToken, {})).status, 409, 'she has arrived');
  assert.equal((await call('PUT', `/referrals/${b.id}`, nurse.accessToken, edit)).status, 409);

  // ---- an acknowledged referral can still be cancelled (the desk is told)
  const c = await make(2);
  assert.equal((await call('POST', `/referrals/${c.id}/acknowledge`, doctor.accessToken, {})).status, 200);
  const cc = await call('POST', `/referrals/${c.id}/cancel`, nurse.accessToken, {});
  assert.equal(cc.status, 200);
  assert.equal(cc.body.state, 'CANCELLED');
});

test('real SMS: queued after commit, only to allow-listed numbers, retried with backoff, sign-in codes never stored (NOT-3)', async (t) => {
  if (skipReason) return t.skip(skipReason);
  const http = require('node:http');
  const { SmsDispatcher } = require('../dist/notifications/sms-dispatcher');

  // A fake EgoSMS: nothing real is ever sent.
  const seen = [];
  let answer = { Status: 'OK', Cost: 25 };
  const server = http.createServer((req, res) => {
    let b = '';
    req.on('data', (c) => (b += c));
    req.on('end', () => { seen.push(JSON.parse(b)); res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(answer)); });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const KEYS = ['EGOSMS_USERNAME', 'EGOSMS_PASSWORD', 'EGOSMS_API_URL', 'EGOSMS_SENDER_ID', 'SMS_ALLOWLIST'];
  const saved = Object.fromEntries(KEYS.map((k) => [k, process.env[k]]));
  // Numbers from the END of the demo list: earlier tests already used codes for the first accounts (a code can be re-sent only after a minute).
  const demo = (await call('GET', '/family/demo-accounts')).body;
  const lastKin = [...demo].reverse().find((a) => a.role === 'KIN' && !a.phone.endsWith('780000013'));
  const [lastMother, otherMother] = [...demo].reverse().filter((a) => a.role === 'MOTHER');
  Object.assign(process.env, { EGOSMS_USERNAME: 'test-user', EGOSMS_PASSWORD: 'test-pass', EGOSMS_SENDER_ID: 'MamaCare', EGOSMS_API_URL: `http://127.0.0.1:${server.address().port}/`, SMS_ALLOWLIST: `0780 000 013, ${lastKin.phone}` });
  try {
    const dispatcher = new SmsDispatcher(prisma);
    const nurse = await login('KAM-001');
    const doctor = await login('NAK-001');
    const mothers = await call('GET', '/mothers', nurse.accessToken);
    const harriet = mothers.body.find((m) => m.name === 'Nakato Harriet');
    // She shares referral updates with her next of kin (an earlier test may have switched that off, and the rule is respected).
    await prisma.familySharing.upsert({ where: { motherId: harriet.id }, create: { motherId: harriet.id, referral: true, facility: true, urgency: true, instructions: true, reminders: true }, update: { referral: true } });
    const ref = (await call('POST', '/referrals', nurse.accessToken, { id: uuidv7(), idemKey: uuidv7(), motherId: harriet.id, fromFacilityId: nurse.session.memberships[0].facilityId, toFacilityId: doctor.session.memberships[0].facilityId, reason: 'SMS test', urgency: 'URGENT', createdAt: now() })).body;

    // 1. The kin SMS is queued for the allow-listed number only; the other kin is logged as before. Nothing leaves yet.
    const kin = await prisma.notification.findMany({ where: { referralId: ref.id, templateCode: 'KIN_REFERRED' } });
    const moses = kin.find((r) => r.recipient.endsWith('780000013'));
    const other = kin.find((r) => r !== moses);
    assert.equal(moses.deliveryStatus, 'QUEUED', 'a real SMS waits for the worker');
    assert.equal(other.deliveryStatus, 'SENT', 'a number not on the allow-list is only logged (mock)');
    assert.equal(seen.length, 0, 'nothing leaves inside the transaction');

    // 2. The worker sends it: right number, sender id, reference code, no patient detail.
    assert.equal(await dispatcher.tick(), 1);
    assert.equal(seen.length, 1);
    assert.deepEqual(seen[0].userdata, { username: 'test-user', password: 'test-pass' });
    const m0 = seen[0].msgdata[0];
    assert.equal(m0.number, '256780000013');
    assert.equal(m0.senderid, 'MamaCare');
    assert.ok(m0.message.includes(ref.referenceCode));
    assert.ok(!/Harriet|Kamwokya|pressure|haemoglobin/i.test(m0.message), 'no patient detail');
    const sent = await prisma.notification.findUnique({ where: { id: moses.id } });
    assert.equal(sent.deliveryStatus, 'SENT');
    assert.equal(sent.attempts, 1);
    assert.equal(sent.cost, 25);
    assert.ok(sent.sentAt);
    assert.equal(await dispatcher.tick(), 0, 'sent messages are not sent again');

    // 3. A refusal is retried with backoff and never records the text.
    answer = { Status: 'Failed', Message: 'Wrong Username or Password.' };
    await call('POST', `/referrals/${ref.id}/cancel`, nurse.accessToken, {});
    const t0 = new Date();
    assert.equal(await dispatcher.tick(t0), 1);
    let row = await prisma.notification.findFirst({ where: { referralId: ref.id, templateCode: 'KIN_CANCELLED', recipient: { endsWith: '780000013' } } });
    assert.equal(row.deliveryStatus, 'QUEUED');
    assert.equal(row.attempts, 1);
    assert.match(row.lastError, /Wrong Username or Password/);
    assert.ok(!row.lastError.includes(row.body), 'the text is not in the error');
    assert.ok(row.nextAttemptAt.getTime() > t0.getTime(), 'waits before the next try');
    assert.equal(await dispatcher.tick(new Date(t0.getTime() + 1000)), 0, 'not due yet');
    assert.equal(await dispatcher.tick(new Date(t0.getTime() + 4000)), 1, 'due after the backoff');
    answer = { Status: 'OK', Cost: 25 };
    assert.equal(await dispatcher.tick(new Date(t0.getTime() + 25_000)), 1);
    row = await prisma.notification.findUnique({ where: { id: row.id } });
    assert.equal(row.deliveryStatus, 'SENT');
    assert.equal(row.attempts, 3);
    assert.equal(row.lastError, null);

    // 4. A message the gateway keeps refusing ends as FAILED, with the reason, and stops trying.
    answer = { Status: 'Failed', Message: 'Insufficient credit' };
    const stuck = await prisma.notification.create({ data: { id: uuidv7(), facilityId: nurse.session.memberships[0].facilityId, channel: 'SMS', recipient: '+256 780 000 013', recipientLabel: 'Next of kin', body: 'Mama Care test message', templateCode: 'TEST', templateVersion: 1, idemKey: `sms-test:${uuidv7()}`, deliveryStatus: 'QUEUED' } });
    for (let i = 0; i < 6; i++) await dispatcher.tick(new Date(Date.now() + (i + 1) * 120_000));
    const failed = await prisma.notification.findUnique({ where: { id: stuck.id } });
    assert.equal(failed.deliveryStatus, 'FAILED');
    assert.equal(failed.attempts, 5);
    assert.match(failed.lastError, /Insufficient credit/);
    answer = { Status: 'OK', Cost: 25 };

    // 5. A family sign-in code goes out right after commit and is never stored.
    const before = seen.length;
    const phone = lastKin.phone; // on the allow-list
    const rc = await call('POST', '/family/request-code', undefined, { phone });
    assert.equal(rc.status, 200);
    assert.equal(seen.length, before + 1, 'sent straight away, not from the queue');
    const sms = seen[seen.length - 1].msgdata[0];
    assert.equal(sms.number, require('../dist/notifications/sms-policy').normalizeUgandaMsisdn(phone));
    const code = sms.message.match(/\b(\d{6})\b/)[1];
    assert.equal(code, rc.body.demoCode, 'the same code that was committed');
    const codeRow = await prisma.notification.findFirst({ where: { templateCode: 'FAMILY_CODE', recipient: phone }, orderBy: { sentAt: 'desc' } });
    assert.equal(codeRow.deliveryStatus, 'SENT');
    assert.ok(!codeRow.body.includes(code) && codeRow.body.includes('******'), 'the stored text is redacted');
    assert.equal(await dispatcher.tick(), 0, 'the queue never carries the secret');

    // 6. A synthetic number that is not allow-listed is never texted.
    const n = seen.length;
    const rc2 = await call('POST', '/family/request-code', undefined, { phone: lastMother.phone });
    assert.equal(rc2.status, 200);
    assert.equal(seen.length, n, 'no real SMS to a number that is not on the allow-list');

    // 7. In a demo environment with no allow-list, nothing real leaves at all.
    process.env.SMS_ALLOWLIST = '';
    const m = seen.length;
    const rc3 = await call('POST', '/family/request-code', undefined, { phone: otherMother.phone });
    assert.equal(rc3.status, 200);
    assert.equal(seen.length, m, 'demo-blocked: nothing real is sent');
  } finally {
    for (const k of KEYS) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; }
    server.close();
  }
});

test('contract: another facility reads her record with her consent, a next of kin\'s, or in an emergency (REG-9)', async (t) => {
  if (skipReason) return t.skip(skipReason);
  const nurse = await login('KAM-001');      // her home facility
  const doctor = await login('NAK-001');     // the new facility
  const nak = doctor.session.memberships[0].facilityId;
  const kam = nurse.session.memberships[0].facilityId;

  // A mother with a phone, chosen from the END of the demo list (earlier tests used the first accounts' sign-in codes).
  const demo = (await call('GET', '/family/demo-accounts')).body;
  // Not the last two (the SMS test above signed them in just now: a code can be re-sent only after a minute).
  const pick = [...demo].reverse().filter((a) => a.role === 'MOTHER')[3];
  const mothers = (await call('GET', '/mothers', nurse.accessToken)).body;
  const digits = (p) => p.replace(/\D/g, '');
  const mum = mothers.find((m) => m.phone && digits(m.phone) === digits(pick.phone));
  assert.ok(mum, 'found the chosen mother');
  // She has an HIV result at her own facility.
  const hiv = await call('POST', `/mothers/${mum.id}/observations`, nurse.accessToken, { id: uuidv7(), idemKey: uuidv7(), code: 'HIV', qualitative: 'NEGATIVE', resultStatus: 'RECORDED', clientTime: now() });
  assert.equal(hiv.status, 200, JSON.stringify(hiv.body));

  // 1. Found by exact Mama Care ID: a summary, who can consent (masked), and no access yet.
  const found = await call('POST', '/mothers/lookup', doctor.accessToken, { identifier: mum.careId });
  assert.equal(found.status, 200);
  assertContract('POST /mothers/lookup', 'response', found.body);
  const s0 = found.body[0];
  assert.equal(s0.access, null);
  assert.ok(s0.consenters.some((c) => c.role === 'MOTHER' && /^ends \d{3}$/.test(c.phoneHint)));
  const kin = s0.consenters.find((c) => c.role === 'KIN');
  assert.ok(kin && kin.kinId, 'a next of kin can be chosen');
  assert.ok(!JSON.stringify(s0).includes(mum.phone), 'her phone number is never shown in full');
  assert.ok(!s0.results.some((r) => r.code === 'HIV'), 'HIV is not in the lookup summary');

  // 2. Not at your own facility's mother; and nothing opens without consent.
  assert.equal((await call('POST', `/mothers/${mum.id}/access/request`, nurse.accessToken, { facilityId: kam, via: 'MOTHER' })).status, 409, 'she is at the nurse\'s own facility');
  assert.equal((await call('GET', `/mothers/${mum.id}/shared`, doctor.accessToken)).status, 403, 'no consent, no record');
  assert.equal((await call('POST', `/mothers/${mum.id}/access/request`, nurse.accessToken, { facilityId: nak, via: 'MOTHER' })).status, 403, 'you must hold a role at the facility you ask for');

  // 3. Her own consent: a code to HER phone. The code is never stored.
  const reqA = { facilityId: nak, via: 'MOTHER' };
  assertContract('POST /mothers/:id/access/request', 'request', reqA);
  const a = await call('POST', `/mothers/${mum.id}/access/request`, doctor.accessToken, reqA);
  assert.equal(a.status, 200, JSON.stringify(a.body));
  assertContract('POST /mothers/:id/access/request', 'response', a.body);
  assert.match(a.body.sentTo, /^Mother \(ends \d{3}\)$/);
  const codeRow = await prisma.notification.findFirst({ where: { motherId: mum.id, templateCode: 'ACCESS_CODE' }, orderBy: { sentAt: 'desc' } });
  assert.ok(codeRow && codeRow.body.includes('******') && !codeRow.body.includes(a.body.demoCode), 'the stored text is redacted');
  assert.equal((await call('POST', `/mothers/${mum.id}/access/grant`, doctor.accessToken, { challengeId: a.body.challengeId, code: a.body.demoCode === '000000' ? '111111' : '000000' })).status, 401, 'a wrong code is refused');
  assert.equal((await call('POST', `/mothers/${mum.id}/access/grant`, nurse.accessToken, { challengeId: a.body.challengeId, code: a.body.demoCode })).status, 404, 'only the person who asked can use the code');
  const grantA = await call('POST', `/mothers/${mum.id}/access/grant`, doctor.accessToken, { challengeId: a.body.challengeId, code: a.body.demoCode });
  assert.equal(grantA.status, 200, JSON.stringify(grantA.body));
  assertContract('POST /mothers/:id/access/grant', 'response', grantA.body);
  assert.equal(grantA.body.consentBy, 'MOTHER');
  assert.equal(grantA.body.includeSensitive, false);
  assert.ok(Math.abs(Date.parse(grantA.body.expiresAt) - Date.now() - 90 * 864e5) < 60_000, 'ninety days');
  assert.equal((await call('POST', `/mothers/${mum.id}/access/grant`, doctor.accessToken, { challengeId: a.body.challengeId, code: a.body.demoCode })).status, 401, 'a code works once');

  // 4. Now the new facility reads her history, read-only; HIV stays out; the view is audited.
  const shared = await call('GET', `/mothers/${mum.id}/shared`, doctor.accessToken);
  assert.equal(shared.status, 200, JSON.stringify(shared.body));
  assertContract('GET /mothers/:id/shared', 'response', shared.body);
  assert.ok(shared.body.episodes.length >= 1 && shared.body.episodes[0].visits.length >= 1, 'she has a history to read');
  assert.ok(!JSON.stringify(shared.body).includes('"HIV"'), 'HIV is not shared without her specific yes');
  assert.ok((await prisma.auditEntry.count({ where: { action: 'mother.shared_view', entityId: mum.id } })) >= 1);
  const listed = await call('GET', '/records-access', doctor.accessToken);
  assertContract('GET /records-access', 'response', listed.body);
  assert.ok(listed.body.some((x) => x.motherId === mum.id && x.viewCount >= 1));
  const again = await call('POST', '/mothers/lookup', doctor.accessToken, { identifier: mum.careId });
  assert.ok(again.body[0].access, 'the lookup now shows the facility already has access');

  // 5. HIV and syphilis only with HER specific yes.
  const b = await call('POST', `/mothers/${mum.id}/access/request`, doctor.accessToken, { facilityId: nak, via: 'MOTHER', includeSensitive: true });
  const grantB = await call('POST', `/mothers/${mum.id}/access/grant`, doctor.accessToken, { challengeId: b.body.challengeId, code: b.body.demoCode });
  assert.equal(grantB.body.includeSensitive, true);
  const sharedB = await call('GET', `/mothers/${mum.id}/shared`, doctor.accessToken);
  assert.ok(JSON.stringify(sharedB.body).includes('"HIV"'), 'with her specific consent the result is shared');

  // 6. A next of kin can consent only when she cannot answer, with a reason, for less time, and never for HIV.
  const kinBad = [{ facilityId: nak, via: 'KIN', kinId: kin.kinId }, { facilityId: nak, via: 'KIN', kinId: kin.kinId, reason: 'short' }, { facilityId: nak, via: 'KIN', kinId: kin.kinId, reason: 'She is unconscious in theatre', includeSensitive: true }];
  for (const bad of kinBad) assert.equal((await call('POST', `/mothers/${mum.id}/access/request`, doctor.accessToken, bad)).status, 400, JSON.stringify(bad));
  const reqK = { facilityId: nak, via: 'KIN', kinId: kin.kinId, reason: 'She is unconscious and cannot answer' };
  assertContract('POST /mothers/:id/access/request', 'request', reqK);
  const k = await call('POST', `/mothers/${mum.id}/access/request`, doctor.accessToken, reqK);
  assert.equal(k.status, 200, JSON.stringify(k.body));
  assert.match(k.body.sentTo, new RegExp(`^${kin.label} \\(ends \\d{3}\\)$`));
  const grantK = await call('POST', `/mothers/${mum.id}/access/grant`, doctor.accessToken, { challengeId: k.body.challengeId, code: k.body.demoCode });
  assert.equal(grantK.status, 200);
  assert.equal(grantK.body.consentBy, 'KIN');
  assert.equal(grantK.body.includeSensitive, false);
  assert.ok(Math.abs(Date.parse(grantK.body.expiresAt) - Date.now() - 14 * 864e5) < 60_000, 'fourteen days');
  assert.ok(await prisma.notification.findFirst({ where: { motherId: mum.id, templateCode: 'ACCESS_NOTICE' } }), 'she is told someone consented for her');

  // 7. Emergency: a reason, 24 hours, the in-charge is alerted, and she is told.
  assert.equal((await call('POST', `/mothers/${mum.id}/access/emergency`, doctor.accessToken, { facilityId: nak, reason: 'too short' })).status, 400);
  const em = { facilityId: nak, reason: 'Unconscious on arrival, eclamptic fit, no one reachable' };
  assertContract('POST /mothers/:id/access/emergency', 'request', em);
  const e = await call('POST', `/mothers/${mum.id}/access/emergency`, doctor.accessToken, em);
  assert.equal(e.status, 200, JSON.stringify(e.body));
  assertContract('POST /mothers/:id/access/emergency', 'response', e.body);
  assert.equal(e.body.consentBy, 'EMERGENCY');
  assert.ok(Math.abs(Date.parse(e.body.expiresAt) - Date.now() - 864e5) < 60_000, 'twenty-four hours');
  const alerts = await prisma.notification.findMany({ where: { templateCode: 'ACCESS_EMERGENCY', facilityId: nak } });
  assert.ok(alerts.length >= 1, 'the in-charge is alerted');
  for (const n of alerts) assert.ok(!/eclamp|unconscious|fit/i.test(n.body) && !n.body.includes(mum.name), 'no patient detail in the alert');
  assert.ok(!(await prisma.auditEntry.findMany({ where: { action: 'mother.access_emergency' } })).some((x) => JSON.stringify(x.detail).includes('eclamptic')), 'the reason is not written to the audit detail');

  // 8. She sees who has access and ends it. A next of kin cannot.
  const phone = pick.phone;
  const rc = await call('POST', '/family/request-code', undefined, { phone });
  const ver = await call('POST', '/family/verify', undefined, { phone, code: rc.body.demoCode });
  assert.equal(ver.status, 200, JSON.stringify(ver.body));
  const fam = ver.body.accessToken;
  const mine = await call('GET', '/family/access', fam);
  assert.equal(mine.status, 200);
  assertContract('GET /family/access', 'response', mine.body);
  assert.ok(mine.body.grants.length >= 4 && mine.body.grants.every((g) => g.facilityName === doctor.session.memberships[0].facilityName));
  for (const g of mine.body.grants) {
    const rv = await call('POST', `/family/access/${g.id}/revoke`, fam, {});
    assert.equal(rv.status, 200);
    assertContract('POST /family/access/:id/revoke', 'response', rv.body);
  }
  assert.equal((await call('GET', `/mothers/${mum.id}/shared`, doctor.accessToken)).status, 403, 'once she ends it, the record closes');
  assert.equal((await call('GET', '/family/access', fam)).body.grants.length, 0);
  assert.equal((await call('POST', `/family/access/${grantA.body.id}/revoke`, fam, {})).status, 200, 'ending it twice is harmless');
  assert.equal((await call('GET', '/mothers', fam)).status, 401, 'family tokens never open staff routes');

  // 9. A code is dead after five wrong tries, and nobody can be pestered without limit.
  const c = await call('POST', `/mothers/${mum.id}/access/request`, doctor.accessToken, { facilityId: nak, via: 'MOTHER' });
  const wrong = c.body.demoCode === '000000' ? '111111' : '000000';
  for (let i = 0; i < 5; i++) assert.equal((await call('POST', `/mothers/${mum.id}/access/grant`, doctor.accessToken, { challengeId: c.body.challengeId, code: wrong })).status, 401);
  assert.equal((await call('POST', `/mothers/${mum.id}/access/grant`, doctor.accessToken, { challengeId: c.body.challengeId, code: c.body.demoCode })).status, 401, 'locked after five tries');
  await call('POST', `/mothers/${mum.id}/access/request`, doctor.accessToken, { facilityId: nak, via: 'MOTHER' });
  assert.equal((await call('POST', `/mothers/${mum.id}/access/request`, doctor.accessToken, { facilityId: nak, via: 'MOTHER' })).status, 429, 'at most five requests an hour for one mother');
});

test('contract: clinic texts to the mother and next of kin, visit reminders, and kin updates that respect her sharing (NOT-8, REM-1)', async (t) => {
  if (skipReason) return t.skip(skipReason);
  const { ReminderWorker } = require('../dist/reminders/reminder.worker');
  const { NotificationService } = require('../dist/notifications/notification.service');
  const nurse = await login('KAM-001');
  const doctor = await login('NAK-001');
  const kam = nurse.session.memberships[0].facilityId;
  const nak = doctor.session.memberships[0].facilityId;
  const mothers = (await call('GET', '/mothers', nurse.accessToken)).body;
  const harriet = mothers.find((m) => m.name === 'Nakato Harriet');
  const text = (id, body, who = nurse) => call('POST', `/mothers/${id}/messages`, who.accessToken, body);

  // ---- 1. a nurse texts the mother
  const ask = { idemKey: uuidv7(), to: 'MOTHER', template: 'VISIT_REMINDER' };
  assertContract('POST /mothers/:id/messages', 'request', ask);
  const a = await text(harriet.id, ask);
  assert.equal(a.status, 200, JSON.stringify(a.body));
  assertContract('POST /mothers/:id/messages', 'response', a.body);
  assert.equal(a.body.to, 'Mother');
  assert.equal(a.body.status, 'SENT');
  assert.match(a.body.text, /^MamaCare: you have a clinic visit at Kamwokya HC III on /);
  assert.equal((await text(harriet.id, ask)).body.id, a.body.id, 'the same request twice sends one text');

  // ---- 2. only approved wordings, never anything clinical
  for (const bad of ['Your blood pressure is high, come in', 'Your HIV result is ready', 'Please come, you are at high risk']) {
    const r = await text(harriet.id, { idemKey: uuidv7(), to: 'MOTHER', template: 'CUSTOM', text: bad });
    assert.equal(r.status, 422, bad);
  }
  const ok = await text(harriet.id, { idemKey: uuidv7(), to: 'MOTHER', template: 'CUSTOM', text: 'Please bring your clinic card' });
  assert.equal(ok.status, 200);
  assert.equal(ok.body.text, 'MamaCare (Kamwokya HC III): Please bring your clinic card');
  for (const bad of [{ to: 'KIN' }, { to: 'MOTHER', template: 'CUSTOM' }, { to: 'MOTHER', template: 'COME_TO_CLINIC', text: 'x' }, { to: 'MOTHER', kinId: uuidv7() }, { to: 'MOTHER', template: 'CUSTOM', text: 'x'.repeat(141) }]) {
    assert.equal((await text(harriet.id, { idemKey: uuidv7(), template: 'COME_TO_CLINIC', ...bad })).status, 400, JSON.stringify(bad));
  }

  // ---- 3. to a next of kin: consent decides; a kin who did not agree is recorded as not sent
  const kins = (await call('POST', '/mothers/lookup', doctor.accessToken, { identifier: harriet.careId })).body[0].consenters.filter((c) => c.role === 'KIN');
  const toKin = await text(harriet.id, { idemKey: uuidv7(), to: 'KIN', kinId: kins[0].kinId, template: 'COME_TO_CLINIC' });
  assert.equal(toKin.status, 200, JSON.stringify(toKin.body));
  assert.equal(toKin.body.to, 'Next of kin');
  assert.equal(toKin.body.status, 'SENT');
  assert.match(toKin.body.text, /ask your family member to come to Kamwokya HC III/);
  const noConsent = await prisma.consent.findFirst({ where: { purpose: 'SMS_KIN', granted: false, nextOfKinId: { not: null } } });
  assert.ok(noConsent, 'the seed has a next of kin who did not agree');
  const refused = await text(noConsent.motherId, { idemKey: uuidv7(), to: 'KIN', kinId: noConsent.nextOfKinId, template: 'CALL_CLINIC' });
  assert.equal(refused.status, 200);
  assert.equal(refused.body.status, 'SUPPRESSED');
  assert.match(refused.body.reason, /No SMS consent/);

  // ---- 4. only her own facility's staff; a limit per day; an audit trail without the text
  assert.equal((await text(harriet.id, { idemKey: uuidv7(), to: 'MOTHER', template: 'COME_TO_CLINIC' }, doctor)).status, 403, 'not another facility');
  const target = mothers.find((m) => m.phone && m.id !== harriet.id);
  const codes = [];
  for (let i = 0; i < 12; i++) codes.push((await text(target.id, { idemKey: uuidv7(), to: 'MOTHER', template: 'COME_TO_CLINIC' })).status);
  assert.ok(codes.includes(429) && codes.filter((c) => c === 200).length === 10, `ten a day, then refused: ${codes}`);
  const audit = await prisma.auditEntry.findMany({ where: { action: 'mother.message_sent', entityId: harriet.id } });
  assert.ok(audit.length >= 2 && audit.every((x) => !JSON.stringify(x.detail).includes('clinic card')), 'the text itself is not in the audit');

  // ---- 5. visit reminders: day-of text to her, kin hear before and after only, never in quiet hours, never twice
  const reminders = new ReminderWorker(prisma, new NotificationService(prisma));
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Kampala', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  const tenAm = new Date(`${today}T10:00:00+03:00`);
  assert.equal(await reminders.tick(new Date(`${today}T22:30:00+03:00`)), 0, 'nothing at night');
  assert.equal(await reminders.tick(new Date(`${today}T05:00:00+03:00`)), 0, 'nothing before seven');
  await prisma.familySharing.upsert({ where: { motherId: harriet.id }, create: { motherId: harriet.id, referral: true, facility: true, urgency: true, instructions: true, reminders: false }, update: { reminders: false } });
  const n = await reminders.tick(tenAm);
  assert.ok(n > 0, 'reminders went out');
  const rows = await prisma.notification.findMany({ where: { templateCode: { startsWith: 'REMINDER_' } } });
  assert.ok(rows.some((r) => r.templateCode === 'REMINDER_DAY') && rows.some((r) => r.templateCode === 'REMINDER_MISSED'), 'due today and missed visits');
  assert.ok(!rows.some((r) => r.templateCode === 'REMINDER_DAY_KIN'), 'the morning-of text is for her only');
  assert.ok(rows.some((r) => r.templateCode === 'REMINDER_MISSED_KIN'), 'kin who agreed hear about a missed visit');
  assert.ok(!rows.some((r) => r.motherId === harriet.id && r.recipientLabel === 'Next of kin'), 'she stopped reminders to her next of kin');
  for (const r of rows) assert.ok(!/Harriet|pressure|haemoglobin/i.test(r.body) && r.body.includes('Kamwokya HC III') || r.body.startsWith('Mama Care:'), 'facility and a date only');
  const before = await prisma.notification.count({ where: { templateCode: { startsWith: 'REMINDER_' } } });
  await reminders.tick(tenAm);
  assert.equal(await prisma.notification.count({ where: { templateCode: { startsWith: 'REMINDER_' } } }), before, 'a second run repeats nothing');

  // ---- 6. next of kin hear that she arrived, and only if she shares referral updates
  await prisma.familySharing.update({ where: { motherId: harriet.id }, data: { referral: true } });
  const mk = async () => (await call('POST', '/referrals', nurse.accessToken, { id: uuidv7(), idemKey: uuidv7(), motherId: harriet.id, fromFacilityId: kam, toFacilityId: nak, reason: 'Kin update test', urgency: 'URGENT', createdAt: now() })).body;
  const r1 = await mk();
  await call('POST', `/referrals/${r1.id}/acknowledge`, doctor.accessToken, {});
  assert.equal((await call('POST', `/referrals/${r1.id}/arrive`, doctor.accessToken, {})).status, 200);
  const arrived = await prisma.notification.findMany({ where: { referralId: r1.id, templateCode: 'KIN_ARRIVED' } });
  assert.ok(arrived.length >= 1 && arrived.some((x) => x.deliveryStatus === 'SENT'), 'kin who agreed are told');
  assert.ok(arrived.every((x) => x.body.includes(r1.referenceCode) && !x.body.includes('Harriet')), 'facility and code only');
  await prisma.familySharing.update({ where: { motherId: harriet.id }, data: { referral: false } });
  const r2 = await mk();
  const quiet = await prisma.notification.findMany({ where: { referralId: r2.id, templateCode: 'KIN_REFERRED' } });
  assert.ok(quiet.length >= 1 && quiet.every((x) => x.deliveryStatus === 'SUPPRESSED' && /chose not to share/.test(x.suppressedReason)), 'she stopped sharing: no text goes to kin');
  await prisma.familySharing.update({ where: { motherId: harriet.id }, data: { referral: true, reminders: true } });
});

test('contract: community, mothers and clinicians ask and reply without identity, with votes, reports and moderation (COM-1)', async (t) => {
  if (skipReason) return t.skip(skipReason);
  const seen = []; // every body any caller got: none may carry who a mother is
  const api = async (method, route, token, body, expect) => {
    const r = await call(method, route, token, body);
    if (r.body !== undefined) seen.push(JSON.stringify(r.body));
    if (expect !== undefined) assert.equal(r.status, expect, `${method} ${route} -> ${r.status} ${JSON.stringify(r.body)}`);
    return r;
  };
  const okc = (route, kind, body) => assertContract(route, kind, body);
  const famIn = async (phone) => {
    const rc = await call('POST', '/family/request-code', undefined, { phone });
    const v = await call('POST', '/family/verify', undefined, { phone, code: rc.body.demoCode });
    assert.equal(v.status, 200, JSON.stringify(v.body));
    return v.body;
  };
  const A = await famIn('+256770001004'); // mothers 4, 5, 6 and 8 have phones in the seed
  const B = await famIn('+256770001005');
  const C = await famIn('+256770001006');
  const D = await famIn('+256770001007');
  const KIN = await famIn('+256780001008'); // mother 4's next of kin
  assert.equal(KIN.role, 'KIN');
  const nurse = (await login('KAM-001')).accessToken;
  const doctor = (await login('NAK-001')).accessToken;
  const admin = (await login('ADM-001')).accessToken;

  // Sign-in is required.
  assert.equal((await call('GET', '/community/rooms')).status, 401);

  // Her public name is random, stable, and not hers.
  const meA = await api('GET', '/community/me', A.accessToken, undefined, 200);
  okc('GET /community/me', 'response', meA.body);
  assert.match(meA.body.handle, /^Mama-\d{4}$/);
  assert.ok(meA.body.canPost && !meA.body.canModerate);
  assert.equal((await api('GET', '/community/me', A.accessToken)).body.handle, meA.body.handle, 'the handle is stable');
  const meK = await api('GET', '/community/me', KIN.accessToken, undefined, 200);
  assert.ok(!meK.body.canPost && meK.body.handle === null, 'next of kin read, never write');
  const meN = await api('GET', '/community/me', nurse, undefined, 200);
  assert.ok(meN.body.canPost && meN.body.canModerate && meN.body.kind === 'NURSING');
  assert.ok(!(await api('GET', '/community/me', admin)).body.canPost, 'an administrator moderates, and does not wear the clinician badge');

  // Rooms: five, one hosted by nurses.
  const rooms = await api('GET', '/community/rooms', A.accessToken, undefined, 200);
  okc('GET /community/rooms', 'response', rooms.body);
  assert.equal(rooms.body.length, 5);
  const room = (slug) => rooms.body.find((r) => r.slug === slug);
  assert.equal(room('ask-a-nurse').hostRole, 'NURSING');
  assert.ok(rooms.body.every((r) => r.postCount >= 0) && room('nutrition').postCount >= 1);

  // The seeded, invented conversation is there; the hidden-from-nobody collapsed spam is folded.
  const list = await api('GET', '/community/posts', A.accessToken, undefined, 200);
  okc('GET /community/posts', 'response', list.body);
  assert.ok(list.body.items.length >= 8);
  assert.ok(list.body.items.some((p) => p.status === 'COLLAPSED'));
  assert.ok(list.body.items.every((p) => p.reportCount === undefined), 'report counts are for staff only');

  // Draft check: danger signs inform, contact details block.
  const warn = await api('POST', '/community/check', A.accessToken, { text: 'I am bleeding heavily and my vision is blurred' }, 200);
  okc('POST /community/check', 'response', warn.body);
  assert.ok(warn.body.dangerSign && warn.body.labels.length === 2 && warn.body.blocked === null);
  assert.ok((await api('POST', '/community/check', A.accessToken, { text: 'call 0700 111 222' })).body.blocked);

  // Posting.
  const idem = uuidv7();
  const bad = await api('POST', '/community/posts', A.accessToken, { idemKey: idem, roomId: room('pregnancy').id, title: 'Need help', body: 'Please call me on 0700 123 456' });
  assert.equal(bad.status, 422);
  assert.ok(!(await api('GET', '/community/posts?q=Need%20help', A.accessToken)).body.items.length, 'the blocked post was not saved');
  const req = { idemKey: idem, roomId: room('pregnancy').id, title: 'Heavy bleeding at 30 weeks, what do I do?', body: 'I have been bleeding heavily since last night and I feel dizzy.' };
  okc('POST /community/posts', 'request', req);
  const made = await api('POST', '/community/posts', A.accessToken, req, 200);
  okc('POST /community/posts', 'response', made.body);
  const post = made.body;
  assert.ok(post.dangerSign && post.mine && post.author.name === meA.body.handle && post.author.kind === 'MOTHER' && post.author.verified === false);
  assert.equal((await api('POST', '/community/posts', A.accessToken, req, 200)).body.id, post.id, 'the same request never posts twice');
  assert.equal((await api('POST', '/community/posts', B.accessToken, req)).status, 409, 'a request id belongs to its author');
  assert.equal((await api('POST', '/community/posts', KIN.accessToken, req)).status, 403, 'next of kin cannot write');
  assert.equal((await api('POST', '/community/posts', admin, { ...req, idemKey: uuidv7() })).status, 403);
  assert.equal((await api('POST', '/community/posts', A.accessToken, { ...req, idemKey: uuidv7(), authorKind: 'CLINICAL' })).status, 400, 'a client cannot name its own badge');
  assert.equal((await api('GET', `/community/posts/${post.id}`, KIN.accessToken)).status, 200, 'next of kin can read');

  // Replies: a nurse's badge comes from the server; mothers' notices are in-app and say nothing medical.
  const rn = await api('POST', `/community/posts/${post.id}/replies`, nurse, { idemKey: uuidv7(), body: 'Please go to your nearest clinic now. This cannot wait for replies here.' }, 200);
  okc('POST /community/posts/:id/replies', 'response', rn.body);
  assert.deepEqual([rn.body.author.kind, rn.body.author.name, rn.body.author.verified], ['NURSING', 'Nurse Prossy', true]);
  assert.equal(rn.body.author.facilityName, 'Kamwokya HC III');
  const rd = await api('POST', `/community/posts/${post.id}/replies`, doctor, { idemKey: uuidv7(), body: 'I agree with the nurse. Please do not wait.' }, 200);
  assert.deepEqual([rd.body.author.kind, rd.body.author.name], ['CLINICAL', 'Dr. Okello']);
  const rb = await api('POST', `/community/posts/${post.id}/replies`, B.accessToken, { idemKey: uuidv7(), body: 'Praying for you, go now.' }, 200);
  assert.ok(rb.body.author.name !== meA.body.handle && /^Mama-\d{4}$/.test(rb.body.author.name) && !rb.body.author.verified);
  const nested = await api('POST', `/community/posts/${post.id}/replies`, C.accessToken, { idemKey: uuidv7(), body: 'Same happened to me, they helped.', parentId: rb.body.id }, 200);
  assert.equal(nested.body.parentId, rb.body.id);
  assert.equal((await api('POST', `/community/posts/${post.id}/replies`, C.accessToken, { idemKey: uuidv7(), body: 'too deep', parentId: nested.body.id })).status, 422, 'one level deep');
  assert.equal((await api('POST', `/community/posts/${post.id}/replies`, A.accessToken, { idemKey: uuidv7(), body: 'email me a@b.co' })).status, 422);
  const th = await api('GET', `/community/posts/${post.id}`, A.accessToken, undefined, 200);
  okc('GET /community/posts/:id', 'response', th.body);
  assert.equal(th.body.post.replyCount, 4);
  assert.ok(th.body.post.answeredByStaff);
  assert.equal(th.body.replies.length, 4);
  assert.ok(th.body.replies.every((r) => !('authorMotherId' in r) && !('motherId' in r)));

  const nt = await api('GET', '/community/notices', A.accessToken, undefined, 200);
  okc('GET /community/notices', 'response', nt.body);
  assert.equal(nt.body.unread, 4);
  assert.ok(nt.body.items.some((n) => n.kind === 'STAFF_REPLY') && nt.body.items.every((n) => !/nearest clinic|cannot wait|do not wait|Praying/i.test(n.text)), 'a notice never repeats what others wrote');
  assert.equal((await api('GET', '/community/notices', B.accessToken)).body.items.some((n) => n.postId === post.id), true, 'the mother she answered is told');
  await api('POST', '/community/notices/read', A.accessToken, {}, 200);
  assert.equal((await api('GET', '/community/notices', A.accessToken)).body.unread, 0);
  assert.equal((await prisma.notification.count({ where: { OR: [{ templateCode: { contains: 'COMMUNITY' } }, { body: { contains: post.title.slice(0, 15) } }] } })), 0, 'no SMS or push for community activity');

  // Votes: one each, never your own.
  const up = await api('PUT', `/community/posts/${post.id}/vote`, B.accessToken, { value: 1 }, 200);
  okc('PUT /community/posts/:id/vote', 'response', up.body);
  assert.deepEqual([up.body.score, up.body.myVote], [1, 1]);
  assert.equal((await api('PUT', `/community/posts/${post.id}/vote`, B.accessToken, { value: 1 })).body.score, 1, 'voting again does not stack');
  assert.equal((await api('PUT', `/community/posts/${post.id}/vote`, C.accessToken, { value: 1 })).body.score, 2);
  assert.equal((await api('PUT', `/community/posts/${post.id}/vote`, B.accessToken, { value: -1 })).body.score, 0, 'changing a vote moves the score by two');
  assert.equal((await api('PUT', `/community/posts/${post.id}/vote`, B.accessToken, { value: 0 })).body.score, 1);
  assert.equal((await api('PUT', `/community/posts/${post.id}/vote`, A.accessToken, { value: 1 })).status, 403, 'not your own');
  assert.equal((await api('PUT', `/community/posts/${post.id}/vote`, KIN.accessToken, { value: 1 })).status, 403);
  const rv = await api('PUT', `/community/replies/${rn.body.id}/vote`, A.accessToken, { value: 1 }, 200);
  okc('PUT /community/replies/:id/vote', 'response', rv.body);
  assert.equal(rv.body.score, 1);
  assert.equal((await api('GET', `/community/posts/${post.id}`, A.accessToken)).body.post.score, 1);

  // Search and sort.
  const found = await api('GET', '/community/posts?q=IRON', B.accessToken, undefined, 200);
  assert.ok(found.body.items.length >= 1 && found.body.items.every((p) => /iron/i.test(p.title + p.body)));
  const inRoom = await api('GET', '/community/posts?room=nutrition', B.accessToken, undefined, 200);
  assert.ok(inRoom.body.items.every((p) => p.roomId === room('nutrition').id));
  const unanswered = await api('GET', '/community/posts?sort=unanswered', B.accessToken, undefined, 200);
  assert.ok(unanswered.body.items.length >= 1 && unanswered.body.items.every((p) => p.replyCount === 0));
  const top = (await api('GET', '/community/posts?sort=top', B.accessToken, undefined, 200)).body.items.map((p) => p.score);
  assert.deepEqual(top, [...top].sort((x, y) => y - x));
  assert.equal((await api('GET', '/community/posts?room=nope', B.accessToken)).status, 404);

  // Reports: three people fold it; only staff see the queue; staff hide with a reason; the author is told; audited without the text.
  const spam = await api('POST', '/community/posts', D.accessToken, { idemKey: uuidv7(), roomId: room('clinic').id, title: 'Buy my miracle tonic', body: 'Cures everything, stop taking your tablets.' }, 200);
  const rp = await api('POST', `/community/posts/${spam.body.id}/report`, A.accessToken, { reason: 'SPAM' }, 200);
  okc('POST /community/posts/:id/report', 'response', rp.body);
  await api('POST', `/community/posts/${spam.body.id}/report`, A.accessToken, { reason: 'SPAM' }, 200); // twice counts once
  assert.equal((await api('POST', `/community/posts/${spam.body.id}/report`, D.accessToken, { reason: 'SPAM' })).status, 403, 'not your own');
  assert.equal((await api('GET', '/community/posts?room=clinic', B.accessToken)).body.items.find((p) => p.id === spam.body.id).status, 'VISIBLE', 'one report does not fold it');
  await api('POST', `/community/posts/${spam.body.id}/report`, B.accessToken, { reason: 'MEDICAL_ADVICE', note: 'tells people to stop tablets' }, 200);
  await api('POST', `/community/posts/${spam.body.id}/report`, C.accessToken, { reason: 'SPAM' }, 200);
  assert.equal((await api('GET', '/community/posts?room=clinic', B.accessToken)).body.items.find((p) => p.id === spam.body.id).status, 'COLLAPSED');
  assert.equal((await call('GET', '/community/reports', A.accessToken)).status, 401, 'a mother cannot see the queue');
  const q = await api('GET', '/community/reports', nurse, undefined, 200);
  okc('GET /community/reports', 'response', q.body);
  const item = q.body.find((x) => x.targetId === spam.body.id);
  assert.ok(item && item.reportCount === 3 && item.reasons.includes('MEDICAL_ADVICE'));
  assert.ok(q.body.some((x) => /Herbal mix/.test(x.postTitle)), 'the seeded reported post is in the queue');
  assert.equal((await call('POST', `/community/posts/${spam.body.id}/moderate`, A.accessToken, { action: 'HIDE', reason: 'spam' })).status, 401, 'a mother cannot moderate');
  assert.equal((await api('POST', `/community/posts/${spam.body.id}/moderate`, nurse, { action: 'HIDE' })).status, 400, 'say why');
  await api('POST', `/community/posts/${spam.body.id}/moderate`, nurse, { action: 'HIDE', reason: 'Advice to stop treatment' }, 200);
  const hiddenForB = (await api('GET', '/community/posts?room=clinic', B.accessToken)).body.items.find((p) => p.id === spam.body.id);
  assert.equal(hiddenForB, undefined, 'hidden posts leave the list for everyone else');
  assert.equal((await api('GET', `/community/posts/${spam.body.id}`, B.accessToken)).status, 404);
  const mineHidden = await api('GET', `/community/posts/${spam.body.id}`, D.accessToken, undefined, 200);
  assert.deepEqual([mineHidden.body.post.status, mineHidden.body.post.hiddenReason], ['HIDDEN', 'Advice to stop treatment']);
  const forStaff = (await api('GET', '/community/posts?room=clinic', doctor)).body.items.find((p) => p.id === spam.body.id);
  assert.ok(forStaff && forStaff.status === 'HIDDEN' && forStaff.body.includes('Cures everything'), 'staff still see it');
  assert.ok((await api('GET', '/community/notices', D.accessToken)).body.items.some((n) => n.kind === 'HIDDEN' && n.text.includes('Advice to stop treatment')));
  assert.ok(!(await api('GET', '/community/reports', nurse)).body.some((x) => x.targetId === spam.body.id), 'the reports are settled');
  const audit = await prisma.auditEntry.findMany({ where: { action: 'community.hide' } });
  assert.ok(audit.length === 1 && !JSON.stringify(audit[0].detail).includes('miracle') && !JSON.stringify(audit[0].detail).includes('stop treatment'), 'the log holds ids, not words');
  await api('POST', `/community/posts/${spam.body.id}/moderate`, admin, { action: 'UNHIDE' }, 200);
  assert.equal((await api('GET', `/community/posts/${spam.body.id}`, B.accessToken, undefined, 200)).body.post.status, 'VISIBLE');
  const dismissTarget = q.body.find((x) => /Herbal mix/.test(x.postTitle));
  await api('POST', `/community/posts/${dismissTarget.targetId}/moderate`, doctor, { action: 'DISMISS' }, 200);
  assert.ok(!(await api('GET', '/community/reports', nurse)).body.some((x) => x.targetId === dismissTarget.targetId));

  // Deleting: your own only.
  assert.equal((await api('DELETE', `/community/replies/${rb.body.id}`, C.accessToken)).status, 403);
  await api('DELETE', `/community/replies/${rb.body.id}`, B.accessToken, undefined, 200);
  assert.equal((await api('GET', `/community/posts/${post.id}`, A.accessToken)).body.post.replyCount, 3);
  assert.equal((await api('DELETE', `/community/posts/${post.id}`, B.accessToken)).status, 403);
  await api('DELETE', `/community/posts/${spam.body.id}`, D.accessToken, undefined, 200);
  assert.equal((await api('GET', `/community/posts/${spam.body.id}`, D.accessToken)).status, 404);

  // A flood is slowed, not allowed.
  let last;
  for (let i = 0; i < 22; i++) {
    last = await call('POST', '/community/posts', C.accessToken, { idemKey: uuidv7(), roomId: room('clinic').id, title: `Question number ${i}`, body: 'What should I bring?' });
    if (last.status === 429) break;
  }
  assert.equal(last.status, 429);

  // Nothing any caller was ever sent says who a mother is.
  const everything = seen.join('\n');
  for (const secret of [A.viewerName, B.viewerName, C.viewerName, D.viewerName, '+256770001004', '+256770001005', 'authorMotherId', 'authorUserId', '"motherId"', 'MC-']) {
    assert.ok(!everything.includes(secret), `a response leaked: ${secret}`);
  }
});

test('contract: a mother is edited by her own facility, phones are saved one way, nothing but field names is logged (REG-13)', async (t) => {
  if (skipReason) return t.skip(skipReason);
  const nurse = await login('KAM-001');
  const doctor = await login('NAK-001');
  const kam = nurse.session.memberships[0].facilityId;
  const reg = {
    id: uuidv7(), idemKey: `reg-${uuidv7()}`, facilityId: kam, name: 'Edit Test Synthetic', estimatedAge: 24, village: 'Bukoto', languageCode: 'en',
    phone: '0770 009 100', lmp: new Date(Date.now() - 100 * 864e5).toISOString().slice(0, 10), gravida: 2, parity: 1, riskFactors: [],
    consent: { smsMother: true, shareWithKin: true, postnatalFollowUp: true, readAloud: true, recordedBy: 'Prossy' },
    nextOfKin: [{ name: 'Partner', phone: '0780 009 101', relationship: 'Spouse' }, { name: 'Sister', phone: '+256780009102', relationship: 'Sister' }],
    clientTime: now(),
  };
  const made = await call('POST', '/mothers', nurse.accessToken, reg);
  assert.equal(made.status, 200, JSON.stringify(made.body));
  const id = made.body.id;
  assert.equal(made.body.phone, '+256770009100', 'the number she typed with spaces is saved as +256');

  const prof = await call('GET', `/mothers/${id}/profile`, nurse.accessToken);
  assert.equal(prof.status, 200);
  assertContract('GET /mothers/:id/profile', 'response', prof.body);
  assert.deepEqual(prof.body.nextOfKin.map((k) => k.phone), ['+256780009101', '+256780009102']);
  assert.ok(prof.body.smsMother && prof.body.edd && prof.body.gravida === 2);
  assert.equal((await call('GET', `/mothers/${id}/profile`, doctor.accessToken)).status, 403, 'another facility cannot read or edit her profile');
  assert.equal((await call('PUT', `/mothers/${id}`, doctor.accessToken, { village: 'Elsewhere' })).status, 403);

  // Edit: name, phone in a different spelling, a kin's number, due date and gravida.
  const kinId = prof.body.nextOfKin[0].id;
  const ask = { name: 'Edited Name Synthetic', village: 'Kisenyi', phone: '+256 771 009 200', edd: '2027-03-01', gravida: 3, bloodGroup: 'O+', nationalId: 'CF9000000EDIT', nextOfKin: [{ id: kinId, name: 'Partner New', phone: '0781 009 201', relationship: 'Husband' }] };
  assertContract('PUT /mothers/:id', 'request', ask);
  const up = await call('PUT', `/mothers/${id}`, nurse.accessToken, ask);
  assert.equal(up.status, 200, JSON.stringify(up.body));
  assertContract('PUT /mothers/:id', 'response', up.body);
  assert.deepEqual([up.body.name, up.body.village, up.body.phone, up.body.edd, up.body.gravida, up.body.bloodGroup], ['Edited Name Synthetic', 'Kisenyi', '+256771009200', '2027-03-01', 3, 'O+']);
  const after = await call('GET', `/mothers/${id}/profile`, nurse.accessToken);
  const kinAfter = after.body.nextOfKin.find((k) => k.id === kinId);
  assert.deepEqual([kinAfter.name, kinAfter.phone, kinAfter.relationship, after.body.nationalId], ['Partner New', '+256781009201', 'Husband', 'CF9000000EDIT']);
  const ids = await prisma.mother.findUnique({ where: { id } });
  assert.ok(ids.careId && ids.code === made.body.code, 'her Mama Care ID and code do not change');

  // The log names the fields and nothing she told us.
  const log = await prisma.auditEntry.findMany({ where: { action: 'mother.update', entityId: id } });
  assert.equal(log.length, 1);
  const text = JSON.stringify(log[0].detail);
  for (const f of ['name', 'village', 'phone', 'edd', 'gravida', 'bloodGroup', 'nationalId']) assert.ok(text.includes(`"${f}"`), `field ${f} is listed`);
  for (const secret of ['Edited', 'Kisenyi', '771009200', 'CF9000000EDIT', '2027-03-01', 'Partner New']) assert.ok(!text.includes(secret), `the log must not hold ${secret}`);
  // Saving the same thing again changes nothing and logs nothing.
  assert.equal((await call('PUT', `/mothers/${id}`, nurse.accessToken, { village: 'Kisenyi' })).status, 200);
  assert.equal((await prisma.auditEntry.count({ where: { action: 'mother.update', entityId: id } })), 1);

  // Phone: another mother's number is refused; clearing is allowed; texts need a fresh yes.
  const other = await prisma.mother.findFirst({ where: { id: { not: id }, phone: { not: null } } });
  assert.equal((await call('PUT', `/mothers/${id}`, nurse.accessToken, { phone: other.phone.replace('+256', '0') })).status, 409, 'a number another mother has, in any spelling');
  assert.equal((await call('PUT', `/mothers/${id}`, nurse.accessToken, { phone: '12ab' })).status, 400);
  const cleared = await call('PUT', `/mothers/${id}`, nurse.accessToken, { phone: null });
  assert.equal(cleared.body.phone, null);
  assert.equal((await call('GET', `/mothers/${id}/profile`, nurse.accessToken)).body.smsMother, false, 'without a phone she cannot be texted');
  await call('PUT', `/mothers/${id}`, nurse.accessToken, { phone: '0772009300', smsMother: true });
  assert.equal((await call('GET', `/mothers/${id}/profile`, nurse.accessToken)).body.smsMother, true);
  const consents = await prisma.consent.findMany({ where: { motherId: id, purpose: 'SMS_MOTHER' }, orderBy: { grantedAt: 'asc' } });
  assert.ok(consents.length >= 2, 'consent is appended, never edited');

  // Her number now works for sign-in and the old one does not.
  const rc = await call('POST', '/family/request-code', undefined, { phone: '0772 009 300' });
  assert.ok(rc.body.demoCode, 'the new number gets a code');
  assert.equal((await call('POST', '/family/request-code', undefined, { phone: '0770 009 100' })).body.demoCode, undefined, 'the old number is nobody now');

  // Age rules and unknown things.
  assert.equal((await call('PUT', `/mothers/${id}`, nurse.accessToken, { estimatedAge: 16 })).status, 422, 'a minor needs a guardian on record');
  assert.equal((await call('PUT', `/mothers/${id}`, nurse.accessToken, { nextOfKin: [{ id: uuidv7(), name: 'X', phone: '0780000000', relationship: 'Y' }] })).status, 422);
  assert.equal((await call('PUT', `/mothers/${id}`, nurse.accessToken, {})).status, 400, 'nothing to change');
  assert.equal((await call('PUT', `/mothers/${id}`, nurse.accessToken, { careId: 'MC-AAAA-BBBB' })).status, 400, 'her ID is not editable');
  assert.equal((await call('PUT', `/mothers/${id}`, undefined, { village: 'x' })).status, 401);
});

test('contract: one text to every mother who agreed, with a preview, a daily limit and nothing medical (NOT-14)', async (t) => {
  if (skipReason) return t.skip(skipReason);
  const nurse = await login('KAM-001');
  const doctor = await login('NAK-001');
  const kam = nurse.session.memberships[0].facilityId;
  const nak = doctor.session.memberships[0].facilityId;

  const aud = await call('GET', `/messages/audience?facilityId=${kam}`, nurse.accessToken);
  assert.equal(aud.status, 200, JSON.stringify(aud.body));
  assertContract('GET /messages/audience', 'response', aud.body);
  assert.equal(aud.body.total, aud.body.willReceive + aud.body.noConsent + aud.body.noPhone);
  assert.ok(aud.body.willReceive >= 10, 'the demo has mothers who agreed');
  assert.equal(aud.body.dailyLimit, 3);
  assert.equal((await call('GET', `/messages/audience?facilityId=${kam}`, doctor.accessToken)).status, 403, 'another facility cannot see or text her mothers');
  assert.equal((await call('GET', `/messages/audience?facilityId=${nak}`, nurse.accessToken)).status, 403);
  assert.equal((await call('GET', `/messages/audience?facilityId=${kam}`)).status, 401);

  const text = 'Antenatal clinic is open this Tuesday. Please bring your card.';
  const ask = { idemKey: uuidv7(), facilityId: kam, text };
  assertContract('POST /messages/broadcast', 'request', ask);
  // Medical words, other facilities and a long text are refused before anything is sent.
  const before = await prisma.notification.count({ where: { templateCode: 'MANUAL_BROADCAST' } });
  const bad = await call('POST', '/messages/broadcast', nurse.accessToken, { ...ask, idemKey: uuidv7(), text: 'Your haemoglobin result is ready' });
  assert.equal(bad.status, 422);
  assert.ok(/haemoglobin/i.test(bad.body.error.message), 'the message names the word to take out');
  assert.equal((await call('POST', '/messages/broadcast', doctor.accessToken, ask)).status, 403);
  assert.equal((await call('POST', '/messages/broadcast', nurse.accessToken, { ...ask, idemKey: uuidv7(), text: 'x'.repeat(141) })).status, 400);
  assert.equal(await prisma.notification.count({ where: { templateCode: 'MANUAL_BROADCAST' } }), before, 'nothing was written by the refusals');

  const r = await call('POST', '/messages/broadcast', nurse.accessToken, ask);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assertContract('POST /messages/broadcast', 'response', r.body);
  assert.equal(r.body.sent, aud.body.willReceive);
  assert.equal(r.body.notSent, aud.body.noConsent + aud.body.noPhone);
  assert.equal(r.body.text, `MamaCare (Kamwokya HC III): ${text}`);
  const rows = await prisma.notification.findMany({ where: { templateCode: 'MANUAL_BROADCAST' } });
  assert.equal(rows.length - before, aud.body.willReceive);
  const names = (await prisma.mother.findMany({ select: { name: true } })).map((m) => m.name.split(' ')[0]);
  for (const n of rows) {
    assert.equal(n.body, r.body.text, 'every mother gets the same words');
    assert.ok(n.facilityId === kam && n.recipientLabel === 'Mother');
    assert.ok(!names.some((x) => x.length > 3 && n.body.includes(x)), 'no name in it');
  }
  const heard = new Set(rows.map((x) => x.motherId));
  const refused = await prisma.mother.findMany({ where: { facilityId: kam, id: { notIn: [...heard] } }, select: { id: true } });
  assert.equal(refused.length, aud.body.noConsent + aud.body.noPhone, 'the others got no message and no record');
  const one = rows[0];
  const log = await call('GET', `/mothers/${one.motherId}/messages`, nurse.accessToken);
  assert.ok(log.body.some((m) => m.text === r.body.text), 'it shows in her message log');

  // The same request again sends nothing more; the log holds counts, not words.
  const again = await call('POST', '/messages/broadcast', nurse.accessToken, ask);
  assert.equal(again.body.sent, r.body.sent);
  assert.equal(await prisma.notification.count({ where: { templateCode: 'MANUAL_BROADCAST' } }), rows.length, 'a replay adds nothing');
  const audit = await prisma.auditEntry.findMany({ where: { action: 'messages.broadcast' } });
  assert.equal(audit.length, 1);
  assert.ok(!JSON.stringify(audit[0].detail).includes('Tuesday') && audit[0].detail.recipients === aud.body.willReceive);

  // Three a day.
  for (const n of [2, 3]) assert.equal((await call('POST', '/messages/broadcast', nurse.accessToken, { ...ask, idemKey: uuidv7(), text: `Reminder number ${n}` })).status, 200);
  const fourth = await call('POST', '/messages/broadcast', nurse.accessToken, { ...ask, idemKey: uuidv7(), text: 'Reminder number 4' });
  assert.equal(fourth.status, 429);
  assert.equal((await call('GET', `/messages/audience?facilityId=${kam}`, nurse.accessToken)).body.sentToday, 3);
});

test('contract: texts from the clinic also show in the mother\'s app, and the demo mother arrives with a full app (MSG-12)', async (t) => {
  if (skipReason) return t.skip(skipReason);
  const nurse = await login('KAM-001');
  const harriet = (await prisma.mother.findFirst({ where: { code: 'M-0001' } }));
  const phone = '+256700000013';
  const rc = await call('POST', '/family/request-code', undefined, { phone });
  const ver = await call('POST', '/family/verify', undefined, { phone, code: rc.body.demoCode });
  assert.equal(ver.status, 200);
  const fam = ver.body.accessToken;

  const first = await call('GET', '/family/me', fam);
  assertContract('GET /family/me', 'response', first.body);
  // Her visit opens to everything measured, in plain words, and never shows HIV or syphilis.
  // (An earlier test in this file records one more visit for her, so look at the three the seed gives her.)
  const three = first.body.contacts.slice(0, 3);
  assert.ok(first.body.contacts.length >= 3 && three.map((c) => c.n).join() === '1,2,3', 'the demo mother arrives with three visits on her record');
  assert.ok(three.every((c) => c.followUp && c.details.length >= 4), 'her blood count is still unchecked on each, which is the demo');
  const visit = first.body.contacts[0]; // the booking visit: everything is measured at it
  const labels = visit.details.map((d) => d.label);
  for (const l of ['Blood pressure', 'Weight', 'Blood count (haemoglobin)', 'Blood sugar', 'Protein in urine', 'Tetanus vaccine']) assert.ok(labels.includes(l), `visit shows ${l}`);
  assert.match(visit.details.find((d) => d.label === 'Blood pressure').value, /^\d+\/\d+ mmHg$/);
  assert.match(visit.details.find((d) => d.label === 'Blood count (haemoglobin)').value, /Not checked yet/);
  assert.ok(!JSON.stringify(first.body.contacts).match(/hiv|syphilis|positive/i), 'sensitive results never reach the family view');
  const seeded = first.body.messages.filter((m) => m.kind === 'CLINIC');
  assert.ok(seeded.length >= 3, 'the demo mother has the clinic texts she was sent');
  assert.ok(!first.body.messages.some((m) => /sign-in code|\d{6}/.test(m.text)), 'a sign-in code never shows in the app');
  const notices = await call('GET', '/community/notices', fam);
  assert.ok(notices.body.unread >= 2, 'her question was answered, so Replies has something');
  assert.match((await call('GET', '/community/me', fam)).body.handle, /^Mama-3013$/);

  // A nurse texts her; it is in her app at once, newest first.
  const sent = await call('POST', `/mothers/${harriet.id}/messages`, nurse.accessToken, { idemKey: uuidv7(), to: 'MOTHER', template: 'COME_TO_CLINIC' });
  assert.equal(sent.status, 200, JSON.stringify(sent.body));
  const after = await call('GET', '/family/me', fam);
  assertContract('GET /family/me', 'response', after.body);
  const clinic = after.body.messages.filter((m) => m.kind === 'CLINIC');
  assert.equal(clinic.length, seeded.length + 1);
  assert.equal(clinic[0].text, sent.body.text, 'the same words, newest first');
  assert.equal(clinic[0].urgent, true);

  // Her next of kin do not see her texts.
  const kc = await call('POST', '/family/request-code', undefined, { phone: '+256780000013' });
  const kv = await call('POST', '/family/verify', undefined, { phone: '+256780000013', code: kc.body.demoCode });
  assert.ok(!(await call('GET', '/family/me', kv.body.accessToken)).body.messages.some((m) => m.kind === 'CLINIC'));
});
