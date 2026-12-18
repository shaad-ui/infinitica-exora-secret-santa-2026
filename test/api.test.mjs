import { PGlite } from '@electric-sql/pglite';
import { openPostgresStore } from '../postgres-store.mjs';
import netlifyHandler, { respondFromNetlify } from '../netlify/functions/secret-santa.mjs';
import { createApplication } from '../server.mjs';
import nodemailer from 'nodemailer';
import test from 'node:test';
import assert from 'node:assert/strict';
import { draw, DrawError } from '../draw.mjs';
import { parseRosterCsv } from '../csv.mjs';
import { fixture, adminEmail } from './harness.mjs';

test('draws for even and odd groups are complete derangements', () => {
  for (const count of [2,3,4,14,31,250]) {
    const roster = Array.from({ length: count }, (_, index) => index + 1);
    for (let trial = 0; trial < 10; trial++) {
      const pairs = draw(roster);
      assert.equal(pairs.length, count);
      assert.equal(new Set(pairs.map(([giver]) => giver)).size, count);
      assert.equal(new Set(pairs.map(([, recipient]) => recipient)).size, count);
      assert.ok(pairs.every(([giver, recipient]) => giver !== recipient));
    }
  }
});

test('draw respects exclusions, and reports invalid or impossible rules', () => {
  const exclusions = [{ giver: 1, recipient: 2 }, { giver: 2, recipient: 3 }, { giver: 3, recipient: 1 }];
  assert.ok(draw([1,2,3], exclusions).every(([giver, recipient]) =>
    !exclusions.some(rule => rule.giver === giver && rule.recipient === recipient)));
  assert.throws(() => draw([1,2], [{ giver: 1, recipient: 2 }]), DrawError);
  assert.throws(() => draw([1,2], [{ giver: 1, recipient: 44 }]), DrawError);
  assert.throws(() => draw([1,1]), DrawError);
});

test('CSV supports quotes, CRLF and field validation', () => {
  const records = parseRosterCsv('Name,Email\r\n"Tester, B",test@example.test\r\n');
  assert.deepEqual(records, [{ name: 'Tester, B', email: 'test@example.test' }]);
  assert.throws(() => parseRosterCsv('name,email\nBad,example@example.test,extra'));
  assert.throws(() => parseRosterCsv('name,email\n"Bad,example@example.test'));
});

function testPostgres(t, beforeConnect = () => {}) {
  const postgres = new PGlite();
  const query = (statement, params) => statement.trimStart().startsWith('CREATE TABLE events')
    ? postgres.exec(statement)
    : postgres.query(statement, params);
  const client = { query, release() {} };
  const pool = { query, connect: async () => { beforeConnect(); return client; }, end: async () => {} };
  t.after(() => postgres.close());
  return () => openPostgresStore(null, { seed: false, adminEmail }, pool);
}

test('PostgreSQL initialization can recover after the first connection times out', async t => {
  let attempts = 0;
  const open = testPostgres(t, () => {
    if (++attempts === 1) throw new Error('Connection timed out');
  });
  const store = open();
  t.after(() => store.close());
  await assert.rejects(store.ready, /Connection timed out/);
  await Promise.all([store.ready, store.ready]);
  assert.equal(attempts, 2);
  assert.ok(await store.get('SELECT id FROM events WHERE id=1'));
});

for (const engine of ['SQLite', 'PostgreSQL']) {
test(engine + ': passwordless accounts, role checks, event lifecycle and anonymous data isolation', async t => {
  const storeFactory = engine === 'PostgreSQL' ? testPostgres(t) : undefined;
  const app = await fixture({}, { storeFactory });
  t.after(() => app.close());
  const { api, auth } = app;
  const emailA = 'secret-santa-test-a@gmail.com';
  const emailB = 'secret-santa-test-b@gmail.com';
  assert.equal((await api('dashboard')).status, 401);
  assert.equal((await api('auth/request', { email: emailA })).status, 200);
  assert.equal((await api('auth/verify', { email: emailA, code: '11111111' })).status, 401);
  assert.equal((await api('auth/request', { email: emailA }, null, { Origin: 'https://unknown.example' })).status, 403);
  const admin = (await auth(adminEmail)).cookie;
  assert.ok(admin);
  const result = await api('admin/participant', { name: 'Test A', email: emailA }, admin);
  assert.equal(result.status, 200);
  assert.equal((await api('admin/import', { csv: 'name,email\nTest B,' + emailB + '\nTest C,' }, admin)).status, 200);
  assert.equal((await api('admin/import', { csv: 'name,email\nRollback,rollback@example.test\nDuplicate,' + emailB }, admin)).status, 409);
  let roster = (await api('admin', undefined, admin)).data.participants;
  assert.equal(roster.length, 3);
  const personA = roster.find(person => person.email === emailA);
  const personB = roster.find(person => person.email === emailB);
  const personC = roster.find(person => !person.email);
  assert.equal((await api('admin/launch', { confirm: 'NO' }, admin)).status, 400);
  assert.equal((await api('admin/remove', { id: personC.id }, admin)).status, 200);
  assert.equal((await api('admin/invite', { id: personA.id }, admin)).status, 200);
  assert.equal((await api('admin/invite', { id: personA.id }, admin)).status, 200);
  assert.equal((await api('admin/exclusion', { giver: personA.id, recipient: personB.id, remove: false }, admin)).status, 200);
  assert.equal((await api('admin/launch', { confirm: 'LAUNCH' }, admin)).status, 400);
  assert.equal((await api('admin/exclusion', { giver: personA.id, recipient: personB.id, remove: true }, admin)).status, 200);
  const a = (await auth(emailA)).cookie;
  const b = (await auth(emailB)).cookie;
  assert.ok(a && b);
  assert.equal((await api('admin', undefined, a)).status, 403);
  assert.equal((await api('auth/verify', { email: emailA, code: await app.codeFor(emailA) })).status, 401);
  assert.equal((await api('reveal', {}, a)).status, 409);
  const launch = await api('admin/launch', { confirm: 'LAUNCH' }, admin);
  assert.equal(launch.status, 200);
  assert.equal(launch.data.event.stage, 'live');
  assert.equal(launch.data.assignments, undefined);
  assert.equal((await api('admin/remove', { id: personA.id }, admin)).status, 409);
  assert.equal((await api('dashboard?id=' + personB.id, undefined, a)).data.recipient, null);
  assert.equal((await api('wishlist', { snacks: 'Ginger biscuits' }, b)).status, 200);
  const revealed = await api('reveal', { id: personB.id }, a);
  assert.equal(revealed.status, 200);
  assert.equal(revealed.data.name, 'Test A');
  assert.ok(revealed.data.recipient && revealed.data.recipient.name !== 'Test A');
  assert.deepEqual(Object.keys(revealed.data.recipient).sort(), ['giftSuggestion','name','wishlist']);
  assert.equal(revealed.data.recipient.wishlist.snacks, 'Ginger biscuits');
  assert.match(revealed.data.recipient.giftSuggestion, /Ginger biscuits/);
  assert.equal((await api('dashboard', undefined, b)).data.recipient, null);
  assert.equal((await api('question', { question: 'Would you like a book?', id: personA.id }, a)).status, 200);
  const question = (await api('dashboard', undefined, b)).data.inbox[0];
  assert.deepEqual(Object.keys(question).sort(), ['answer','id','question']);
  assert.equal((await api('reply', { id: question.id, answer: 'Sure' }, a)).status, 404);
  assert.equal((await api('reply', { id: question.id, answer: 'Sure' }, b)).status, 200);
  assert.equal((await api('progress', { status: 'ready' }, a)).status, 200);
  assert.equal((await api('admin', undefined, admin)).data.stats.ready, 1);
  await app.restart();
  assert.deepEqual((await api('dashboard', undefined, a)).data.recipient, revealed.data.recipient);
  assert.equal((await api('auth/logout', {}, a)).status, 200);
  assert.equal((await api('dashboard', undefined, a)).status, 401);
  const aAgain = (await auth(emailA)).cookie;
  assert.deepEqual((await api('dashboard', undefined, aAgain)).data.recipient, revealed.data.recipient);
  assert.equal((await api('admin/close', { confirm: 'CLOSE' }, admin)).status, 200);
  assert.equal((await api('reveal', {}, b)).status, 409);
  assert.equal((await api('admin/reset', { confirm: 'RESET DRAW' }, admin)).status, 200);
  const reset = (await api('dashboard', undefined, aAgain)).data;
  assert.equal(reset.recipient, null);
  assert.deepEqual(reset.sent, []);
  assert.equal(reset.progress, 'planning');
});
}
test('gift signup adds a participant only after email verification and never duplicates the roster entry', async t => {
  const app = await fixture();
  t.after(() => app.close());
  const admin = (await app.auth(adminEmail)).cookie;
  const email = 'new-gift-participant@outlook.com';
  const signup = { signup: true, name: 'New Gift Participant', email };
  assert.equal((await app.api('auth/request', signup)).status, 200);
  assert.equal((await app.api('admin', undefined, admin)).data.participants.length, 0);
  const code = await app.codeFor(email);
  assert.equal((await app.api('auth/verify', { email, code })).status, 401);
  const verified = await app.api('auth/verify', { ...signup, name: 'Different Name', code });
  assert.equal(verified.status, 200);
  assert.ok(verified.cookie);
  assert.equal((await app.api('auth/verify', { ...signup, code })).status, 401);
  assert.equal((await app.api('auth/request', { ...signup, name: 'Different Name' })).status, 200);
  const freshCode = await app.codeFor(email, code);
  assert.equal((await app.api('auth/verify', { ...signup, code: freshCode })).status, 200);
  const roster = (await app.api('admin', undefined, admin)).data.participants;
  assert.deepEqual(roster.map(person => [person.name, person.email]), [[signup.name, email]]);
  await app.api('admin/participant', { name: 'Second Participant' }, admin);
  assert.equal((await app.api('admin/launch', { confirm: 'LAUNCH' }, admin)).status, 200);
  assert.equal((await app.api('auth/request', { ...signup, email: 'late-signup@example.test' })).status, 409);
});

test('self-service setup proves the roster email before the chosen inbox can be linked', async t => {
  const app = await fixture();
  t.after(() => app.close());
  const { api, auth } = app;
  const cookie = (await auth(adminEmail)).cookie;
  const contact = 'employee-setup@example.test';
  const email = 'employee-choice@outlook.com';
  const name = 'Employee Setup';
  assert.equal((await api('admin/participant', { name, email: contact }, cookie)).status, 200);
  assert.deepEqual((await api('auth/setup', { name, contact: email })).data, { ok: true });
  assert.equal((await api('auth/request', { name, email, invite: 'a'.repeat(64) })).status, 404);
  assert.deepEqual((await api('auth/setup', { name: '  EMPLOYEE  setup ', contact })).data, { ok: true });
  const key = await app.setupKeyFor(contact);
  assert.equal((await api('auth/request', { name, email, invite: key })).status, 200);
  const code = await app.codeFor(email);
  assert.equal((await api('auth/verify', { email, code })).status, 401);
  const verified = await api('auth/verify', { email, code, invite: key });
  assert.equal(verified.status, 200);
  assert.equal(verified.data.admin, false);
  assert.equal((await api('auth/request', { name, email, invite: key })).status, 404);
  assert.ok((await auth(email, code)).cookie);

  const unlinked = await api('admin/participant', { name: 'Employee Without Email' }, cookie);
  assert.equal(unlinked.status, 200);
  const noContact = unlinked.data.participants.find(person => person.name === 'Employee Without Email');
  const manual = await api('admin/claim-link', { id: noContact.id }, cookie);
  assert.match(manual.data.setupKey, /^[a-f0-9]{64}$/);
  const secondEmail = 'manual-employee-choice@yahoo.com';
  assert.equal((await api('auth/request', { name: noContact.name, email: secondEmail, invite: manual.data.setupKey })).status, 200);
  assert.equal((await api('auth/verify', { email: secondEmail, code: await app.codeFor(secondEmail), invite: manual.data.setupKey })).status, 200);
});

test('personal invites verify any inbox once and preserve private roster identity', async t => {
  const app = await fixture();
  t.after(() => app.close());
  const { api, auth } = app;
  const admin = (await auth(adminEmail)).cookie;
  const first = await api('admin/participant', { name: 'Unlinked employee' }, admin);
  const person = first.data.participants[0];
  const originalEmail = 'secret-santa-test-previous@gmail.com';
  await api('admin/participant', { name: 'Established employee', email: originalEmail }, admin);
  const oldSession = (await auth(originalEmail)).cookie;
  const launch = await api('admin/launch', { confirm: 'LAUNCH' }, admin);
  assert.equal(launch.status, 200);
  const create = () => api('admin/claim-link', { id: person.id }, admin);
  const token = result => new URL(result.data.url).hash.slice('#invite='.length);
  const superseded = token(await create());
  const invite = token(await create());
  const email = 'secret-santa-test-my-personal-inbox@gmail.com';
  assert.equal((await api('auth/request', { invite: superseded, email })).status, 404);
  assert.equal((await api('auth/request', { invite, email: 'two,recipients@outlook.com' })).status, 400);
  assert.equal((await api('auth/verify', { invite, email: 'missing-domain@', code: '12345678' })).status, 400);
  assert.equal((await api('auth/request', { invite, email: originalEmail })).status, 409);
  assert.equal((await api('auth/request', { invite, email, name: 'Different employee' })).status, 400);
  assert.equal((await api('auth/request', { invite, email, name: '  UNLINKED   employee ' })).status, 200);
  const code = await app.codeFor(email);
  assert.equal((await api('auth/verify', { email, code })).status, 401);
  assert.equal((await api('auth/verify', { invite, email: 'secret-santa-test-different@gmail.com', code })).status, 401);
  const enrolled = await api('auth/verify', { invite, email, code });
  assert.ok(enrolled.cookie);
  const view = await api('dashboard', undefined, enrolled.cookie);
  assert.equal(view.data.name, 'Unlinked employee');
  assert.equal(view.data.recipient, null);
  assert.equal((await api('auth/request', { invite, email })).status, 404);
  assert.equal((await api('admin/claim-link', { id: person.id }, enrolled.cookie)).status, 403);

  const established = launch.data.participants.find(row => row.email === originalEmail);
  const change = token(await api('admin/claim-link', { id: established.id }, admin));
  const preferred = 'secret-santa-test-another-inbox@gmail.com';
  assert.equal((await api('auth/request', { invite: change, email: preferred })).status, 200);
  const firstCode = await app.codeFor(preferred);
  const moved = await api('auth/verify', { invite: change, email: preferred, code: firstCode });
  assert.ok(moved.cookie);
  assert.equal((await api('dashboard', undefined, oldSession)).status, 401);
  assert.equal((await api('dashboard', undefined, moved.cookie)).data.name, 'Established employee');
  assert.ok((await auth(preferred, firstCode)).cookie);
});
test('disabled mail reports the setup issue consistently without consuming request limits', async t => {
  const app = await fixture({ MAIL_MODE: 'disabled' });
  t.after(() => app.close());
  for (let attempt = 0; attempt < 6; attempt++) {
    const response = await app.api('auth/request', { email: 'secret-santa-test-disabled@gmail.com' });
    assert.equal(response.status, 503);
    assert.match(response.data.error, /Email delivery is unavailable/);
  }
});

test('Resend integration sends to the chosen inbox and surfaces provider rejection for a personal invite', async t => {
  const testKey = 'synthetic-test-key';
  const from = 'Secret Santa <santa@sender.example.test>';
  const app = await fixture({ MAIL_MODE: 'resend', MAIL_FROM: from, RESEND_API_KEY: testKey });
  t.after(() => app.close());
  const originalFetch = globalThis.fetch;
  let rejected = false;
  const codes = new Map();
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    if (url !== 'https://api.resend.com/emails') return originalFetch(url, options);
    assert.equal(options.method, 'POST');
    assert.equal(options.headers.Authorization, 'Bearer ' + testKey);
    assert.match(options.headers['Idempotency-Key'], /^login-[a-f0-9]+$/);
    const message = JSON.parse(options.body);
    assert.equal(message.from, from);
    assert.equal(message.to.length, 1);
    const code = message.text.match(/\b\d{8}\b/)?.[0];
    assert.ok(code);
    codes.set(message.to[0], code);
    return rejected
      ? Response.json({ name: 'validation_error', message: 'Sender not verified' }, { status: 403 })
      : Response.json({ id: 'synthetic-provider-id' });
  });
  const { api } = app;
  assert.equal((await api('auth/request', { email: adminEmail })).status, 200);
  const authResult = await api('auth/verify', { email: adminEmail, code: codes.get(adminEmail) });
  assert.ok(authResult.cookie);
  const roster = await api('admin/participant', { name: 'Personal inbox employee' }, authResult.cookie);
  const grant = await api('admin/claim-link', { id: roster.data.participants[0].id }, authResult.cookie);
  const invite = new URL(grant.data.url).hash.slice('#invite='.length);
  const email = 'secret-santa-test-chosen-inbox@gmail.com';
  rejected = true;
  const failure = await api('auth/request', { email, invite });
  assert.equal(failure.status, 502);
  assert.match(failure.data.error, /sender configuration/);
  assert.equal((await api('auth/verify', { email, invite, code: codes.get(email) })).status, 401);
  rejected = false;
  assert.equal((await api('auth/request', { email, invite })).status, 200);
  assert.ok((await api('auth/verify', { email, invite, code: codes.get(email) })).cookie);
});
test('Gmail SMTP sends codes to registered employees on other mail providers over TLS', async t => {
  const sender = 'secret-santa-sender@gmail.com';
  const testPass = 'abcd efgh ijkl mnop';
  const codes = new Map();
  t.mock.method(nodemailer, 'createTransport', options => {
    assert.equal(options.host, 'smtp.gmail.com');
    assert.equal(options.port, 465);
    assert.equal(options.secure, true);
    assert.deepEqual(options.auth, { user: sender, pass: 'abcdefghijklmnop' });
    return {
      async sendMail(message) {
        assert.equal(message.from.address, sender);
        assert.equal(message.subject, 'INFINITICA x EXORA Secret Santa login code');
        assert.match(message.text, /gift exchange/);
        assert.match(message.text, /expires in 10 minutes/);
        assert.doesNotMatch(message.text, /https?:/);
        const code = message.text.match(/\b\d{8}\b/)?.[0];
        assert.ok(code);
        codes.set(message.to, code);
        return { accepted: [message.to], messageId: 'synthetic-smtp-id' };
      }
    };
  });
  const app = await fixture({ MAIL_MODE: 'gmail', GMAIL_USER: sender, GMAIL_APP_PASSWORD: testPass });
  t.after(() => app.close());
  const { api } = app;
  await api('auth/request', { email: adminEmail });
  const organizer = await api('auth/verify', { email: adminEmail, code: codes.get(adminEmail) });
  assert.ok(organizer.cookie);
  const contact = 'smtp-employee@company.example';
  const roster = await api('admin/participant', { name: 'SMTP login test', email: contact }, organizer.cookie);
  const unlinked = 'unlinked-employee@outlook.com';
  assert.equal((await api('auth/request', { email: unlinked })).status, 200);
  assert.ok(codes.has(unlinked));
  const unlinkedCode = codes.get(unlinked);
  const verification = await api('auth/verify', { email: unlinked, code: unlinkedCode });
  assert.deepEqual(verification.data, { ok: true, needsEnrollment: true });
  assert.equal(verification.cookie, undefined);
  assert.equal((await api('auth/verify', { email: unlinked, code: unlinkedCode })).status, 401);
  codes.delete(unlinked);
  assert.equal((await api('auth/request', { email: unlinked, organizer: true })).status, 200);
  assert.equal(codes.has(unlinked), false);
  assert.equal((await api('auth/request', { email: contact })).status, 200);
  assert.ok((await api('auth/verify', { email: contact, code: codes.get(contact) })).cookie);
  const claim = await api('admin/claim-link', { id: roster.data.participants[0].id }, organizer.cookie);
  const invite = new URL(claim.data.url).hash.slice('#invite='.length);
  const email = 'secret-santa-smtp-test@outlook.com';
  const result = await api('auth/request', { email, invite });
  assert.equal(result.status, 200);
  assert.equal(result.data.sender, sender);
  assert.ok((await api('auth/verify', { email, invite, code: codes.get(email) })).cookie);
});
test('Netlify request adapter keeps sessions private and verifies codes after a backend restart', async t => {
  const storeFactory = testPostgres(t);
  const base = 'https://secret-santa.example.test';
  const env = {
    APP_ORIGIN: base, NODE_ENV: 'production', MAIL_MODE: 'resend', ADMIN_EMAIL: adminEmail,
    MAIL_FROM: 'Secret Santa <santa@example.test>', RESEND_API_KEY: 'fake-resend-key',
    OTP_SECRET: 'a4'.repeat(32), SEED_PARTICIPANTS: 'false'
  };
  let code;
  const originalFetch = globalThis.fetch;
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    if (url !== 'https://api.resend.com/emails') return originalFetch(url, options);
    const message = JSON.parse(options.body);
    assert.deepEqual(message.to, [adminEmail]);
    code = message.text.match(/Login code: (\d{8})/)?.[1];
    return Response.json({ id: 'synthetic-email-id' });
  });
  let app = createApplication(env, { store: storeFactory() });
  t.after(() => app.close());
  const api = (path, payload, cookie, origin = base) =>
    respondFromNetlify(app, new Request(base + '/api/' + path, {
      method: payload === undefined ? 'GET' : 'POST',
      headers: {
        ...(payload === undefined ? {} : { 'Content-Type': 'application/json', Origin: origin }),
        ...(cookie ? { Cookie: cookie } : {})
      },
      body: payload === undefined ? undefined : JSON.stringify(payload)
    }), { ip: '192.0.2.17' });
  const failedHost = await netlifyHandler(new Request(base + '/api/event'), {});
  assert.equal(failedHost.status, 503);
  const publicEvent = await api('event');
  assert.equal(publicEvent.status, 200);
  assert.equal(publicEvent.headers.get('cache-control'), 'no-store');
  assert.equal((await api('admin')).status, 401);
  assert.equal((await api('auth/request', { email: adminEmail }, null, 'https://other.example.test')).status, 403);
  assert.equal((await api('auth/request', { email: adminEmail })).status, 200);
  await app.close();
  app = createApplication(env, { store: storeFactory() });
  const verified = await api('auth/verify', { email: adminEmail, code });
  assert.equal(verified.status, 200);
  const cookie = verified.headers.get('set-cookie');
  assert.match(cookie, /HttpOnly; SameSite=Strict; Secure$/);
  await app.close();
  app = createApplication(env, { store: storeFactory() });
  const organizer = await api('admin', undefined, cookie.split(';')[0]);
  assert.equal(organizer.status, 200);
  assert.deepEqual((await organizer.json()).participants, []);
});
