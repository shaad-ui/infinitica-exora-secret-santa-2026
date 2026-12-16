import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { createApplication } from '../server.mjs';

export const adminEmail = 'secret-santa-test-organizer@gmail.com';

export async function fixture(settings = {}, { storeFactory } = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'infinitica-test-'));
  const mailFile = join(dir, 'test-mail.ndjson');
  const env = {
    APP_ORIGIN: 'http://127.0.0.1', MAIL_MODE: 'file', SEED_PARTICIPANTS: 'false',
    DB_PATH: join(dir, 'event.sqlite'), MAIL_FILE: mailFile, ADMIN_EMAIL: adminEmail, ...settings
  };
  let app;
  let base;
  const listen = async (port = 0) => {
    app = createApplication(env, { store: storeFactory?.() });
    await new Promise((resolve, reject) => app.server.listen(port, '127.0.0.1', resolve).once('error', reject));
    base = 'http://127.0.0.1:' + app.server.address().port;
    app.config.origin = base;
  };
  await listen();

  const api = async (path, body, cookie, options = {}) => {
    const headers = body === undefined ? {} : { 'Content-Type': 'application/json', Origin: base };
    if (cookie) headers.Cookie = cookie;
    const response = await fetch(base + '/api/' + path, {
      method: body === undefined ? 'GET' : 'POST',
      body: body === undefined ? undefined : JSON.stringify(body),
      headers: { Connection: 'close', ...headers, ...options }
    });
    return { status: response.status, data: await response.json(), cookie: response.headers.get('set-cookie')?.split(';')[0] };
  };
  const mailValue = async (email, subject, pattern, previous) => {
    for (let attempt = 0; attempt < 50; attempt++) {
      let entries = [];
      try { entries = (await readFile(mailFile, 'utf8')).trim().split('\n').filter(Boolean).map(line => JSON.parse(line)); }
      catch (error) { if (error.code !== 'ENOENT' && !(error instanceof SyntaxError)) throw error; }
      const entry = entries.findLast(item => item.to === email && item.subject.endsWith(subject));
      const value = entry?.text.match(pattern)?.[0];
      if (value && value !== previous) return value;
      await delay(30);
    }
    throw new Error('No ' + subject + ' arrived in the local test outbox.');
  };
  const codeFor = (email, previous) => mailValue(email, 'login code', /\b\d{8}\b/, previous);
  const setupKeyFor = email => mailValue(email, 'setup key', /\b[a-f0-9]{64}\b/);
  const testedCodes = new Map();
  const auth = async (email, afterCode = testedCodes.get(email)) => {
    const request = await api('auth/request', { email });
    if (request.status !== 200) throw new Error('Could not request test code.');
    const code = await codeFor(email, afterCode);
    testedCodes.set(email, code);
    return api('auth/verify', { email, code });
  };
  return {
    get base() { return base; }, api, auth, codeFor, setupKeyFor,
    async restart() {
      const port = app.server.address().port;
      await app.close();
      await listen(port);
    },
    async close() {
      await app.close();
      await rm(dir, { recursive: true, force: true });
    }
  };
}
