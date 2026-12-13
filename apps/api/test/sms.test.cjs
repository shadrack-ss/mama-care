/**
 * EgoSMS client, number rules and the safety policy. No database and no real SMS: a local fake of the EgoSMS endpoint.
 */
const { test, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');

const { sendSms, smsConfigured } = require('../dist/notifications/egosms');
const { normalizeUgandaMsisdn, smsMode, smsMayReach, smsStatus } = require('../dist/notifications/sms-policy');

const KEYS = ['EGOSMS_USERNAME', 'EGOSMS_PASSWORD', 'EGOSMS_SENDER_ID', 'EGOSMS_API_URL', 'SMS_ALLOWLIST', 'FAMILY_DEMO_CODES', 'DEMO_RESET_ENABLED'];
const saved = Object.fromEntries(KEYS.map((k) => [k, process.env[k]]));
afterEach(() => { for (const k of KEYS) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; } });

function fakeEgoSms(answer, status = 200) {
  const seen = [];
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => { seen.push(JSON.parse(body)); res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(answer)); });
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({ seen, url: `http://127.0.0.1:${server.address().port}/`, close: () => server.close() })));
}

test('numbers are normalised the way the shop POS does it', () => {
  for (const n of ['0780900895', '+256 780 900 895', '780900895', '256780900895', '+256-780-900-895']) assert.equal(normalizeUgandaMsisdn(n), '256780900895', n);
  for (const n of ['', '12345', '+44 7700 900123', '0780 90089', 'abc']) assert.equal(normalizeUgandaMsisdn(n), null, n);
});

test('the client posts the EgoSMS request shape and reads Status and Cost', async () => {
  const s = await fakeEgoSms({ Status: 'OK', Cost: 25, MsgFollowUpUniqueCode: 'abc' });
  Object.assign(process.env, { EGOSMS_USERNAME: 'u', EGOSMS_PASSWORD: 'p', EGOSMS_API_URL: s.url, EGOSMS_SENDER_ID: 'MamaCare' });
  assert.equal(smsConfigured(), true);
  const r = await sendSms('256780900895', 'Hello there');
  assert.deepEqual(r, { cost: 25 });
  assert.deepEqual(s.seen[0], { method: 'SendSms', userdata: { username: 'u', password: 'p' }, msgdata: [{ number: '256780900895', message: 'Hello there', senderid: 'MamaCare', priority: 1 }] });
  s.close();
});

test('a refusal comes back as HTTP 200 with another Status, and must throw without echoing the message', async () => {
  const s = await fakeEgoSms({ Status: 'Failed', Message: 'Wrong Username or Password.' });
  Object.assign(process.env, { EGOSMS_USERNAME: 'u', EGOSMS_PASSWORD: 'p', EGOSMS_API_URL: s.url });
  await assert.rejects(() => sendSms('256780900895', 'SECRET-CODE-482913'), (e) => {
    assert.match(e.message, /Wrong Username or Password/);
    assert.ok(!e.message.includes('482913'), 'the text must never appear in an error');
    return true;
  });
  s.close();
});

test('a gateway that is down, or answers with no JSON, throws', async () => {
  const s = await fakeEgoSms('oops', 502);
  Object.assign(process.env, { EGOSMS_USERNAME: 'u', EGOSMS_PASSWORD: 'p', EGOSMS_API_URL: s.url });
  await assert.rejects(() => sendSms('256780900895', 'x'));
  s.close();
  process.env.EGOSMS_API_URL = 'http://127.0.0.1:1/'; // nothing listens
  await assert.rejects(() => sendSms('256780900895', 'x'));
});

test('without credentials the client refuses to send (nothing can leave by accident)', async () => {
  delete process.env.EGOSMS_USERNAME; delete process.env.EGOSMS_PASSWORD;
  await assert.rejects(() => sendSms('256780900895', 'x'), /not configured/);
});

test('safety policy: real SMS only where it cannot reach a stranger', () => {
  for (const k of KEYS) delete process.env[k];
  assert.equal(smsMode(), 'mock', 'no credentials: mock');
  assert.equal(smsMayReach('256780900895'), false);

  Object.assign(process.env, { EGOSMS_USERNAME: 'u', EGOSMS_PASSWORD: 'p' });
  assert.equal(smsMode(), 'live', 'credentials in a non-demo environment: live');
  assert.equal(smsMayReach('256780900895'), true);

  process.env.FAMILY_DEMO_CODES = 'true';
  assert.equal(smsMode(), 'demo-blocked', 'a demo environment with no allow-list never sends for real');
  assert.equal(smsMayReach('256780900895'), false);
  assert.equal(smsStatus(), 'demo-blocked');

  process.env.SMS_ALLOWLIST = '0780 900 895, +256 700 111 222';
  assert.equal(smsMode(), 'live');
  assert.equal(smsMayReach('256780900895'), true, 'allow-listed, however it was typed');
  assert.equal(smsMayReach('256771234567'), false, 'a synthetic demo number is not texted');
  assert.equal(smsStatus(), 'live (allow-list of 2)');

  delete process.env.FAMILY_DEMO_CODES; process.env.DEMO_RESET_ENABLED = 'true';
  process.env.SMS_ALLOWLIST = '';
  assert.equal(smsMode(), 'demo-blocked', 'DEMO_RESET_ENABLED counts as a demo environment too');
});
