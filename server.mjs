import nodemailer from 'nodemailer';
import { createServer } from 'node:http';
import { createHash, createHmac, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import { readFile, appendFile, mkdir } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openLocalStore } from './database.mjs';
import { openPostgresStore } from './postgres-store.mjs';
import { draw, DrawError } from './draw.mjs';
import { parseRosterCsv } from './csv.mjs';

export const wishlistFields = ['hobbies','gifts','snacks','colours','preferences','avoid'];
const giftSuggestionPrompts = {
  gifts: 'Start with this gift preference',
  hobbies: 'Look for a small accessory or kit related to',
  snacks: 'Put together a small treat box featuring',
  preferences: 'Choose a gift that fits this preference',
  colours: 'Use this colour preference when choosing or wrapping the gift'
};

function giftSuggestion(wishlist) {
  let suggestion = 'Pick a small, thoughtful gift within the exchange budget.';
  for (const [key, prompt] of Object.entries(giftSuggestionPrompts)) {
    if (typeof wishlist[key] !== 'string' || !wishlist[key].trim()) continue;
    const words = wishlist[key].trim().replace(/\s+/g, ' ');
    const excerpt = Array.from(words).slice(0, 80).join('');
    suggestion = `${prompt}: “${excerpt}${excerpt.length < words.length ? '…' : ''}”.`;
    break;
  }
  return typeof wishlist.avoid === 'string' && wishlist.avoid.trim()
    ? `${suggestion} Check their “Things to avoid” list before buying.` : suggestion;
}

const statuses = ['planning', 'purchased', 'ready'];
const digest = value => createHash('sha256').update(value).digest('hex');
const assetRoot = new URL('./public/', import.meta.url);
const minute = 60_000;
const day = 24 * 60 * minute;
const emailPattern = /^[\p{L}\p{N}\p{M}!#$%&'*+/=?^_`{|}~-]+(?:\.[\p{L}\p{N}\p{M}!#$%&'*+/=?^_`{|}~-]+)*@[\p{L}\p{N}](?:[\p{L}\p{N}-]*[\p{L}\p{N}])?(?:\.[\p{L}\p{N}](?:[\p{L}\p{N}-]*[\p{L}\p{N}])?)+$/u;
const loopback = new Set(['localhost', '127.0.0.1', '[::1]']);

class RequestError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function requireValue(condition, message, status = 400) {
  if (!condition) throw new RequestError(status, message);
}

function string(value, length, label, optional = false) {
  requireValue(typeof value === 'string' && value.length <= length, `Enter a valid ${label}.`);
  const cleaned = value.trim();
  requireValue(optional || cleaned.length, `Enter a ${label}.`);
  return cleaned;
}

function normalizeEmail(value, optional = false) {
  const email = string(value, 254, 'email address', optional).toLowerCase();
  requireValue(email || optional, 'Enter an email address.');
  requireValue(!email || emailPattern.test(email), 'Enter a valid email address.');
  return email || null;
}

const comparableName = name => name.trim().normalize('NFC').replace(/\s+/g, ' ').toLowerCase();

function gmailAddress(value) {
  const email = normalizeEmail(value);
  requireValue(email.endsWith('@gmail.com'), 'Configure a Gmail address ending in @gmail.com for Gmail SMTP.');
  return email;
}

function id(value) {
  requireValue(Number.isSafeInteger(value) && value > 0, 'Choose a valid participant or message.');
  return value;
}

async function readPayload(request) {
  requireValue(request.headers['content-type']?.split(';')[0] === 'application/json',
    'Send a JSON request.', 415);
  const chunks = [];
  let total = 0;
  for await (const chunk of request) {
    total += chunk.length;
    requireValue(total <= 512_000, 'This request is too large.', 413);
    chunks.push(chunk);
  }
  let body;
  try { body = JSON.parse(Buffer.concat(chunks).toString('utf8')); }
  catch { throw new RequestError(400, 'Send valid JSON.'); }
  requireValue(body && typeof body === 'object' && !Array.isArray(body), 'Send a JSON object.');
  return body;
}

function getConfig(env) {
  const origin = new URL(env.APP_ORIGIN || 'http://localhost:3000');
  const additionalOrigin = env.ADDITIONAL_APP_ORIGIN ? new URL(env.ADDITIONAL_APP_ORIGIN) : null;
  const production = env.NODE_ENV === 'production';
  const mailMode = env.MAIL_MODE || 'disabled';
  const host = env.HOST || '127.0.0.1';
  const adminEmail = env.ADMIN_EMAIL ? normalizeEmail(env.ADMIN_EMAIL) : null;
  const seed = env.SEED_PARTICIPANTS !== 'false';
  if (!['disabled','file','resend','gmail'].includes(mailMode)) throw new Error('Invalid MAIL_MODE.');
  if ((production || !loopback.has(origin.hostname)) && origin.protocol !== 'https:') {
    throw new Error('Use an HTTPS APP_ORIGIN for deployment.');
  }
  if (additionalOrigin && additionalOrigin.protocol !== 'https:') {
    throw new Error('Use an HTTPS ADDITIONAL_APP_ORIGIN for deployment.');
  }
  if (production && (!adminEmail || !['resend','gmail'].includes(mailMode))) {
    throw new Error('Production requires ADMIN_EMAIL and a live email provider (resend or gmail).');
  }
  if (mailMode === 'file' && (production || seed || !loopback.has(origin.hostname) || !loopback.has(host))) {
    throw new Error('Local mail requires loopback hosting and SEED_PARTICIPANTS=false.');
  }
  if (mailMode === 'resend' && (!env.RESEND_API_KEY || !env.MAIL_FROM)) {
    throw new Error('Configure RESEND_API_KEY and MAIL_FROM.');
  }
  let gmailTransport;
  let gmailFrom;
  if (mailMode === 'gmail') {
    const user = gmailAddress(env.GMAIL_USER ?? '');
    const pass = (env.GMAIL_APP_PASSWORD ?? '').replace(/\s/g, '');
    if (!/^[a-z]{16}$/i.test(pass)) throw new Error('Configure a 16-character Google App Password in GMAIL_APP_PASSWORD.');
    gmailFrom = { name: 'INFINITICA x EXORA Secret Santa', address: user };
    gmailTransport = nodemailer.createTransport({
      host: 'smtp.gmail.com',
      port: 465,
      secure: true,
      connectionTimeout: 8000,
      greetingTimeout: 8000,
      socketTimeout: 12000,
      auth: { user, pass }
    });
  }
  return {
    origin: origin.origin, additionalOrigin: additionalOrigin?.origin ?? null,
    secure: origin.protocol === 'https:', mailMode, host, seed,
    gmailTransport, gmailFrom,
    adminEmail, apiKey: env.RESEND_API_KEY, mailFrom: env.MAIL_FROM,
    path: env.DB_PATH || resolve('data/secret-santa.sqlite'),
    mailFile: env.MAIL_FILE || resolve('data/local-mail.ndjson'),
    port: Number(env.PORT || 3000)
  };
}

async function sendMail(config, email, subject, text, key) {
  if (config.mailMode === 'file') {
    await mkdir(dirname(config.mailFile), { recursive: true, mode: 0o700 });
    await appendFile(config.mailFile, JSON.stringify({ to: email, subject, text }) + '\n', { mode: 0o600 });
    return key;
  }
  if (config.gmailTransport) {
    let result;
    try {
      result = await config.gmailTransport.sendMail({ from: config.gmailFrom, to: email, subject, text });
    } catch (error) {
      if (error.code === 'EAUTH') {
        throw new RequestError(502, 'Gmail rejected the sender credentials. Contact your organizer.');
      }
      throw new RequestError(503, 'Gmail could not send the email right now. Try again later.');
    }
    requireValue(result.accepted?.length && result.messageId, 'Gmail did not accept the email address. Contact your organizer.', 502);
    return result.messageId;
  }
  requireValue(config.mailMode === 'resend', 'Email delivery is not configured. Contact the organizer.', 503);
  let response;
  try {
    response = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${config.apiKey}`, 'Content-Type': 'application/json', 'Idempotency-Key': key },
      body: JSON.stringify({ from: config.mailFrom, to: [email], subject, text }),
      signal: AbortSignal.timeout(12_000)
    });
  } catch {
    throw new RequestError(502, 'The email provider is unavailable. Try again later.');
  }
  if (!response.ok) {
    if ([400, 401, 403].includes(response.status)) {
      throw new RequestError(502, 'The email provider rejected the sender configuration. Contact your organizer.');
    }
    throw new RequestError(503, 'Email delivery is temporarily unavailable. Try again in a few minutes.');
  }
  const result = await response.json().catch(() => null);
  requireValue(typeof result?.id === 'string' && result.id.length, 'The email provider did not confirm the send. Try again.', 502);
  return result.id;
}

export function createApplication(env = process.env, { store } = {}) {
  const config = getConfig(env);
  const databaseUrl = env.DATABASE_URL || env.NETLIFY_DATABASE_URL;
  if (databaseUrl && !/^[a-f0-9]{64}$/i.test(env.OTP_SECRET ?? '')) {
    throw new Error('Configure OTP_SECRET as a random 32-byte hex value.');
  }
  const db = store ?? (databaseUrl ? openPostgresStore(databaseUrl, config) : openLocalStore(config.path, config));
  const { get, all, run, transaction } = db;
  const otpKey = env.OTP_SECRET ? Buffer.from(env.OTP_SECRET, 'hex') : randomBytes(32);
  const pendingMail = new Set();
  const event = () => get('SELECT title, exchange_at AS "exchangeAt", budget, rules, stage, revision FROM events WHERE id=1');
  const loginEligible = email => get(`SELECT email, role FROM users WHERE email=?
    AND (role='admin' OR EXISTS (SELECT 1 FROM participants WHERE email=users.email AND active=1))`, email);
  const codeDigest = (email, code) => createHmac('sha256', otpKey).update(email + ':' + code).digest('hex');
  const signupCodeDigest = (email, code) => createHmac('sha256', otpKey).update('signup:' + email + ':' + code).digest('hex');
  const emailLookupKey = email => createHmac('sha256', otpKey).update('unlinked-email:' + email).digest('hex');
  const sessionToken = request => {
    const match = request.headers.cookie?.match(/(?:^|;\s*)santa_session=([a-f0-9]{64})(?:;|$)/);
    return match ? digest(match[1]) : null;
  };
  const sessionCookie = (token, seconds) => `santa_session=${token}; Path=/; Max-Age=${seconds}; HttpOnly; SameSite=Strict${config.secure ? '; Secure' : ''}`;
  const identity = async request => {
    const session = await get('SELECT email FROM sessions WHERE digest=? AND expires_at>?', sessionToken(request), Date.now());
    return session ? loginEligible(session.email) : null;
  };
  const activeParticipant = async user => {
    const person = await get('SELECT id,name FROM participants WHERE email=? AND active=1', user.email);
    requireValue(person, 'You do not have an active participant profile.', 403);
    return person;
  };
  const audit = (user, action) => run('INSERT INTO audit_log (actor,action,recorded_at) VALUES (?,?,?)', user.email, action, Date.now());
  const rate = async (bucket, limit, duration) => {
    const now = Date.now();
    const row = await get(`INSERT INTO rate_limits VALUES (?,1,?) ON CONFLICT(bucket) DO UPDATE SET
      count=CASE WHEN rate_limits.expires_at<=? THEN 1 ELSE rate_limits.count+1 END,
      expires_at=CASE WHEN rate_limits.expires_at<=? THEN excluded.expires_at ELSE rate_limits.expires_at END RETURNING count`,
    digest(bucket), now + duration, now, now);
    requireValue(row.count <= limit, 'Too many requests. Wait a few minutes and try again.', 429);
  };
  const cleanup = async () => {
    const now = Date.now();
    await run('DELETE FROM rate_limits WHERE expires_at<=?', now);
    await run('DELETE FROM sessions WHERE expires_at<=?', now);
    await run('DELETE FROM login_codes WHERE expires_at<=?', now);
    await run('DELETE FROM email_verifications WHERE expires_at<=?', now);
    await run('DELETE FROM participant_signups WHERE expires_at<=?', now);
    await run('DELETE FROM participant_claims WHERE expires_at<=?', now);
  };
  const cleanupSafely = () => db.ready.then(cleanup).catch(() => console.error('Secret Santa database cleanup failed.'));
  const maintenance = setInterval(cleanupSafely, 10 * minute).unref();
  void cleanupSafely();

  async function employeeDashboard(person) {
    const pick = await get(`SELECT a.revealed_at, CASE WHEN a.revealed_at IS NOT NULL THEN p.name END AS name,
      CASE WHEN a.revealed_at IS NOT NULL THEN w.content END AS wishlist,
      COALESCE(g.status,'planning') AS progress FROM assignments a
      JOIN participants p ON p.id=a.recipient LEFT JOIN wishlists w ON w.participant=p.id
      LEFT JOIN gift_progress g ON g.event_id=a.event_id AND g.giver=a.giver
      WHERE a.event_id=1 AND a.giver=?`, person.id);
    const wishlist = pick?.revealed_at ? JSON.parse(pick.wishlist || '{}') : null;
    return {
      name: person.name,
      event: await event(),
      canReveal: Boolean(pick),
      recipient: wishlist ? { name: pick.name, wishlist, giftSuggestion: giftSuggestion(wishlist) } : null,
      progress: pick?.progress || 'planning',
      wishlist: JSON.parse((await get('SELECT content FROM wishlists WHERE participant=?', person.id))?.content || '{}'),
      inbox: await all(`SELECT m.id, m.question, m.answer FROM messages m JOIN assignments a USING(event_id,giver)
        WHERE a.event_id=1 AND a.recipient=? ORDER BY m.id DESC`, person.id),
      sent: await all('SELECT id,question,answer FROM messages WHERE event_id=1 AND giver=? ORDER BY id DESC', person.id)
    };
  }

  async function adminDashboard() {
    return {
      event: await event(),
      participants: await all(`SELECT p.id,p.name,p.email,p.active,
        (SELECT MAX(i.sent_at) FROM invitations i WHERE i.participant=p.id) AS "invitedAt"
        FROM participants p ORDER BY p.name,p.id`),
      exclusions: await all('SELECT giver,recipient FROM exclusions ORDER BY giver,recipient'),
      stats: {
        active: (await get('SELECT CAST(COUNT(*) AS INTEGER) AS n FROM participants WHERE active=1')).n,
        invited: (await get('SELECT CAST(COUNT(DISTINCT participant) AS INTEGER) AS n FROM invitations')).n,
        revealed: (await get('SELECT CAST(COUNT(*) AS INTEGER) AS n FROM assignments WHERE event_id=1 AND revealed_at IS NOT NULL')).n,
        planning: (await get(`SELECT CAST(COUNT(*) AS INTEGER) AS n FROM assignments a LEFT JOIN gift_progress g USING(event_id,giver)
          WHERE a.event_id=1 AND COALESCE(g.status,'planning')='planning'`)).n,
        purchased: (await get("SELECT CAST(COUNT(*) AS INTEGER) AS n FROM gift_progress WHERE status='purchased' AND event_id=1")).n,
        ready: (await get("SELECT CAST(COUNT(*) AS INTEGER) AS n FROM gift_progress WHERE status='ready' AND event_id=1")).n
      }
    };
  }

  async function keepDraft() {
    requireValue((await event()).stage === 'draft', 'The participant list and exclusions are locked after launch.', 409);
  }

  async function saveParticipant(data, participantId = null) {
    const name = string(data.name, 120, 'name');
    const email = normalizeEmail(data.email ?? '', true);
    requireValue(data.active === undefined || typeof data.active === 'boolean', 'Choose an active status.');
    const current = participantId ? await get('SELECT email FROM participants WHERE id=?', participantId) : null;
    if (participantId) requireValue(current, 'Participant not found.', 404);
    requireValue(!email || !await get('SELECT id FROM participants WHERE email=? AND id IS DISTINCT FROM ?', email, participantId),
      'This email is already registered.', 409);
    if (email) await run("INSERT INTO users VALUES (?, 'employee') ON CONFLICT(email) DO NOTHING", email);
    if (current) await run('UPDATE participants SET name=?,email=?,active=? WHERE id=?', name, email, Number(data.active !== false), participantId);
    else await run('INSERT INTO participants (name,email,active) VALUES (?,?,?)', name, email, Number(data.active !== false));
    if (current?.email && current.email !== email) {
      await run("DELETE FROM users WHERE email=? AND role='employee'", current.email);
    }
    if (participantId && (current.email !== email || data.active === false)) {
      await run('DELETE FROM participant_claims WHERE participant=?', participantId);
    }
    if (participantId && current.email !== email) await run('DELETE FROM invitations WHERE participant=?', participantId);
    if (participantId && data.active === false) await run('DELETE FROM exclusions WHERE giver=? OR recipient=?', participantId, participantId);
    if (participantId && current.email !== email) await run('DELETE FROM wishlists WHERE participant=?', participantId);
  }

  async function claimPerson(claimDigest, email) {
    const person = await get(`SELECT p.id, p.name, p.email, c.code_digest, c.code_expires_at, c.attempts
      FROM participant_claims c JOIN participants p ON p.id=c.participant
      WHERE p.active=1 AND c.digest=? AND c.expires_at>?`, claimDigest, Date.now());
    if (!person) return null;
    const taken = await get('SELECT 1 FROM participants WHERE email=? AND id<>?', email, person.id);
    const admin = await get("SELECT 1 FROM users WHERE email=? AND role='admin'", email);
    requireValue(!taken && (!admin || person.email === email), 'Choose an inbox that is not connected to another account.', 409);
    return person;
  }

  function claimDigest(value) {
    if (value === undefined) return null;
    requireValue(typeof value === 'string' && /^[a-f0-9]{64}$/.test(value), 'Open your latest invitation link.');
    return digest(value);
  }

  async function issueClaim(person, lifetime = 14 * day) {
    const token = randomBytes(32).toString('hex');
    const hashed = digest(token);
    await run('INSERT INTO participant_claims (participant,digest,expires_at) VALUES (?,?,?) ON CONFLICT(participant) DO UPDATE SET digest=excluded.digest,expires_at=excluded.expires_at,email=NULL,code_digest=NULL,code_expires_at=NULL,attempts=0',
      person.id, hashed, Date.now() + lifetime);
    return { hashed, token, url: config.origin + '/login#invite=' + token };
  }

  async function handleApi(request, response, path) {
    const method = request.method;
    if (method !== 'GET') {
      requireValue(method === 'POST', 'Method not supported.', 405);
      requireValue(request.headers.origin === config.origin || request.headers.origin === config.additionalOrigin,
        'Send this request from the Secret Santa website.', 403);
    }
    const user = await identity(request);

    if (method === 'GET' && path === '/api/event') return event();
    if (method === 'GET' && path === '/api/session') {
      const employee = user && await get('SELECT id FROM participants WHERE email=? AND active=1', user.email);
      return { signedIn: Boolean(user), admin: user?.role === 'admin', employee: Boolean(employee) };
    }
    const body = method === 'POST' ? await readPayload(request) : null;
    if (method === 'POST' && path === '/api/auth/setup') {
      const contact = normalizeEmail(body.contact);
      const name = comparableName(string(body.name, 120, 'full name'));
      requireValue(config.mailMode !== 'disabled', 'Email delivery is unavailable right now. Contact your organizer.', 503);
      await rate('setup-ip:' + request.socket.remoteAddress, 30, 15 * minute);
      await rate('setup-contact:' + contact, 3, 15 * minute);
      const grant = await transaction(async () => {
        const person = await get('SELECT id,name FROM participants WHERE email=? AND active=1', contact);
        if (!person || comparableName(person.name) !== name) return null;
        return issueClaim(person, 60 * minute);
      });
      if (grant) {
        try {
          await sendMail(config, contact, 'INFINITICA x EXORA Secret Santa setup key',
            `Paste this setup key into Find my match on the Secret Santa site to choose your sign-in email. The key expires in one hour.\n\nSetup key: ${grant.token}\n\nKeep this key private. If you didn’t request it, you can ignore this email.`,
            'setup-' + randomBytes(20).toString('hex'));
        } catch (error) {
          await run('DELETE FROM participant_claims WHERE digest=?', grant.hashed);
          console.error('Secret Santa setup email delivery failed.', error.status || 'unexpected');
        }
      }
      return { ok: true };
    }
    if (method === 'POST' && path === '/api/auth/request') {
      const email = normalizeEmail(body.email);
      requireValue(config.mailMode !== 'disabled', 'Email delivery is unavailable right now. Ask your organizer when it will be ready.', 503);
      const claim = body.signup === true ? null : claimDigest(body.invite);
      const address = request.socket.remoteAddress;
      await rate('request-ip:' + address, 80, 15 * minute);
      await rate('request-mail:' + email, 4, 15 * minute);
      if (body.signup === true) {
        const name = string(body.name, 120, 'full name');
        const code = String(randomInt(100_000_000)).padStart(8, '0');
        const hashed = signupCodeDigest(email, code);
        await rate('unlinked-mail-global', 50, 60 * minute);
        await transaction(async () => {
          await keepDraft();
          await run(`INSERT INTO participant_signups (email,name,digest,expires_at) VALUES (?,?,?,?)
            ON CONFLICT(email) DO UPDATE SET name=excluded.name,digest=excluded.digest,expires_at=excluded.expires_at,attempts=0`,
            email, name, hashed, Date.now() + 10 * minute);
        });
        try {
          await sendMail(config, email, 'INFINITICA x EXORA Secret Santa login code',
            `A Secret Santa signup was requested for ${name}.\n\nSignup code: ${code}\n\nEnter this code on the Sign up for gifts page within 10 minutes. If you didn’t request it, you can ignore this email.`,
            'signup-' + randomBytes(20).toString('hex'));
        } catch (error) {
          await run('DELETE FROM participant_signups WHERE email=? AND digest=?', email, hashed);
          throw error;
        }
        return { ok: true, sender: config.gmailFrom?.address };
      }
      if (claim) await rate('request-invite:' + claim, 8, 15 * minute);
      const account = claim ? await claimPerson(claim, email) : await loginEligible(email);
      if (claim) {
        requireValue(account, 'This invitation has expired or was already used. Ask your organizer for a new link.', 404);
        if (body.name !== undefined) {
          const supplied = string(body.name, 120, 'full name');
          requireValue(comparableName(account.name) === comparableName(supplied), 'Enter the full name on the employee roster.');
        }
      }
      const organizerLogin = body.organizer === true;
      if (organizerLogin && account?.role !== 'admin') return { ok: true, sender: config.gmailFrom?.address };
      if (!claim && !account) await rate('unlinked-mail-global', 50, 60 * minute);
      {
        const code = String(randomInt(100_000_000)).padStart(8, '0');
        const hashed = codeDigest(email, code);
        const lookupKey = emailLookupKey(email);
        if (claim) {
          await run('UPDATE participant_claims SET email=?,code_digest=?,code_expires_at=?,attempts=0 WHERE digest=?',
            email, hashed, Date.now() + 10 * minute, claim);
        } else if (account) {
          await run('INSERT INTO login_codes VALUES (?,?,?,0) ON CONFLICT(email) DO UPDATE SET digest=excluded.digest,expires_at=excluded.expires_at,attempts=0', email, hashed, Date.now() + 10 * minute);
        } else {
          await run('INSERT INTO email_verifications VALUES (?,?,?,0) ON CONFLICT(lookup_key) DO UPDATE SET digest=excluded.digest,expires_at=excluded.expires_at,attempts=0', lookupKey, hashed, Date.now() + 10 * minute);
        }
        const delivery = sendMail(config, email, 'INFINITICA x EXORA Secret Santa login code',
          [
            'A login code was requested for the INFINITICA x EXORA Secret Santa gift exchange.',
            `Login code: ${code}`,
            'Enter this code on the Secret Santa login page you already have open. It expires in 10 minutes.',
            'If you did not request a code, you can ignore this email.'
          ].join('\n\n'),
          'login-' + randomBytes(20).toString('hex')).catch(async error => {
          if (claim) await run('UPDATE participant_claims SET code_digest=NULL,code_expires_at=NULL WHERE digest=? AND code_digest=?', claim, hashed);
          else if (account) await run('DELETE FROM login_codes WHERE email=? AND digest=?', email, hashed);
          else await run('DELETE FROM email_verifications WHERE lookup_key=? AND digest=?', lookupKey, hashed);
          if (claim) throw error;
          console.error('Secret Santa email delivery failed.', error.status || 'unexpected');
        });
        pendingMail.add(delivery);
        void delivery.then(() => pendingMail.delete(delivery), () => pendingMail.delete(delivery));
        if (claim || databaseUrl || config.secure || config.mailMode === 'file') await delivery;
      }
      return { ok: true, sender: config.gmailFrom?.address };
    }
    if (method === 'POST' && path === '/api/auth/verify') {
      const email = normalizeEmail(body.email);
      const claim = body.signup === true ? null : claimDigest(body.invite);
      const code = string(body.code, 8, 'verification code');
      const signup = body.signup === true;
      await rate('verify-ip:' + request.socket.remoteAddress, 120, 15 * minute);
      await rate('verify-email:' + email, 15, 15 * minute);
      if (claim) await rate('verify-invite:' + claim, 15, 15 * minute);
      const token = await transaction(async () => {
        const person = claim ? await claimPerson(claim, email) : null;
        const account = claim ? null : await loginEligible(email);
        if (body.organizer === true && (claim || account?.role !== 'admin')) return null;
        const lookupKey = emailLookupKey(email);
        const unlinked = !signup && !claim && !account;
        const current = signup
          ? await get('SELECT name,digest,expires_at,attempts FROM participant_signups WHERE email=?', email)
          : claim
          ? await get('SELECT code_digest AS digest,code_expires_at AS expires_at,attempts FROM participant_claims WHERE digest=? AND email=?', claim, email)
          : unlinked ? await get('SELECT digest,expires_at,attempts FROM email_verifications WHERE lookup_key=?', lookupKey)
            : await get('SELECT digest,expires_at,attempts FROM login_codes WHERE email=?', email);
        if (!current?.digest || current.expires_at <= Date.now() || current.attempts >= 5
            || (claim && !person)) return null;
        const expected = signup ? signupCodeDigest(email, code) : codeDigest(email, code);
        const matches = timingSafeEqual(Buffer.from(expected, 'hex'), Buffer.from(current.digest, 'hex'));
        if (!matches) {
          if (signup) await run('UPDATE participant_signups SET attempts=attempts+1 WHERE email=?', email);
          else if (claim) await run('UPDATE participant_claims SET attempts=attempts+1 WHERE digest=?', claim);
          else if (unlinked) await run('UPDATE email_verifications SET attempts=attempts+1 WHERE lookup_key=?', lookupKey);
          else await run('UPDATE login_codes SET attempts=attempts+1 WHERE email=?', email);
          return null;
        }
        if (unlinked) {
          await run('DELETE FROM email_verifications WHERE lookup_key=?', lookupKey);
          return { needsEnrollment: true };
        }
        if (signup) {
          const participant = await get('SELECT active FROM participants WHERE email=?', email);
          requireValue(!participant || participant.active, 'Contact your organizer to restore your roster entry.', 403);
          if (!participant && account?.role !== 'admin') {
            await keepDraft();
            await saveParticipant({ name: current.name, email });
          }
          await run('DELETE FROM participant_signups WHERE email=?', email);
        } else if (claim) {
          await run("INSERT INTO users VALUES (?, 'employee') ON CONFLICT(email) DO NOTHING", email);
          await run('UPDATE participants SET email=? WHERE id=?', email, person.id);
          if (person.email && person.email !== email) {
            await run("DELETE FROM users WHERE email=? AND role='employee'", person.email);
          }
          await run('DELETE FROM participant_claims WHERE digest=?', claim);
        }
        const fresh = randomBytes(32).toString('hex');
        await run('DELETE FROM login_codes WHERE email=?', email);
        await run('DELETE FROM sessions WHERE digest=?', sessionToken(request));
        await run('INSERT INTO sessions VALUES (?,?,?)', digest(fresh), email, Date.now() + 7 * day);
        return fresh;
      });
      requireValue(token, 'That code is invalid or expired. Check the code or request a new one.', 401);
      if (token.needsEnrollment) return { ok: true, needsEnrollment: true };
      response.setHeader('Set-Cookie', sessionCookie(token, 7 * day / 1000));
      return { ok: true, admin: (await loginEligible(email)).role === 'admin' };
    }
    if (method === 'POST' && path === '/api/auth/logout') {
      await run('DELETE FROM sessions WHERE digest=?', sessionToken(request));
      response.setHeader('Set-Cookie', sessionCookie('', 0));
      return { ok: true };
    }

    requireValue(user, 'Sign in to continue.', 401);
    if (path.startsWith('/api/admin')) {
      requireValue(user.role === 'admin', 'Administrator access is required.', 403);
      if (method === 'GET' && path === '/api/admin') return adminDashboard();
      requireValue(method === 'POST', 'Page not found.', 404);
      if (path === '/api/admin/claim-link' || path === '/api/admin/invite') {
        const person = await get('SELECT id,email FROM participants WHERE id=? AND active=1', id(body.id));
        requireValue(person, 'Choose an active participant.');
        await rate('invite-admin:' + user.email, 45, 15 * minute);
        await rate('invite-person:' + person.id, 5, 60 * minute);
        if (path === '/api/admin/claim-link') {
          return transaction(async () => {
            const grant = await issueClaim(person);
            await audit(user, 'invitation link created');
            return { url: grant.url, setupKey: grant.token };
          });
        }
        requireValue(person.email, 'Add a contact email or create a link to share directly.');
        requireValue(config.mailMode !== 'disabled', 'Email delivery is unavailable. Create a link to share directly.', 503);
        const grant = await issueClaim(person);
        let providerId;
        try {
          providerId = await sendMail(config, person.email, 'You’re invited to Infinitica Secret Santa',
            `You’re invited to ${(await event()).title}! Open your personal link and enter an email address you control: ${grant.url}\nKeep this link private.`,
            'invite-' + randomBytes(20).toString('hex'));
        } catch (error) {
          await run('DELETE FROM participant_claims WHERE digest=?', grant.hashed);
          throw error;
        }
        await transaction(async () => {
          if (await get('SELECT id FROM participants WHERE id=? AND email=?', person.id, person.email)) {
            await run('INSERT INTO invitations (participant,sent_at,provider_id) VALUES (?,?,?)', person.id, Date.now(), providerId);
          }
          await audit(user, 'invitation sent');
        });
        return adminDashboard();
      }
      return transaction(async () => {
        switch (path) {
          case '/api/admin/event': {
            const title = string(body.title, 120, 'event title');
            const date = string(body.exchangeAt, 40, 'exchange date');
            requireValue(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{3})?Z$/.test(date) && Number.isFinite(Date.parse(date)), 'Enter a valid exchange date.');
            requireValue(Number.isSafeInteger(body.budget) && body.budget > 0 && body.budget <= 1_000_000, 'Enter an INR budget between 1 and 1,000,000.');
            const rules = string(body.rules, 4000, 'event rules');
            await run('UPDATE events SET title=?,exchange_at=?,budget=?,rules=? WHERE id=1', title, new Date(date).toISOString(), body.budget, rules);
            break;
          }
          case '/api/admin/participant':
            await keepDraft();
            await saveParticipant(body, body.id === undefined ? null : id(body.id));
            break;
          case '/api/admin/remove': {
            await keepDraft();
            const person = await get('SELECT email FROM participants WHERE id=?', id(body.id));
            requireValue(person, 'Participant not found.', 404);
            await run('DELETE FROM participants WHERE id=?', body.id);
            if (person.email) await run("DELETE FROM users WHERE email=? AND role='employee'", person.email);
            break;
          }
          case '/api/admin/import':
            await keepDraft();
            for (const row of parseRosterCsv(string(body.csv, 500_000, 'CSV file'))) await saveParticipant(row);
            break;
          case '/api/admin/exclusion': {
            await keepDraft();
            const giver = id(body.giver);
            const recipient = id(body.recipient);
            requireValue(giver !== recipient && (await get('SELECT CAST(COUNT(*) AS INTEGER) AS n FROM participants WHERE active=1 AND id IN (?,?)', giver, recipient)).n === 2,
              'Choose two different active participants.');
            requireValue(typeof body.remove === 'boolean', 'Choose an exclusion action.');
            if (body.remove) await run('DELETE FROM exclusions WHERE giver=? AND recipient=?', giver, recipient);
            else await run('INSERT INTO exclusions VALUES (?,?) ON CONFLICT(giver,recipient) DO NOTHING', giver, recipient);
            break;
          }
          case '/api/admin/launch': {
            await keepDraft();
            requireValue(body.confirm === 'LAUNCH', 'Confirm the launch before generating assignments.');
            const roster = await all('SELECT id FROM participants WHERE active=1');
            const pairs = draw(roster.map(person => person.id), await all('SELECT giver,recipient FROM exclusions'));
            for (const [giver, recipient] of pairs) await run('INSERT INTO assignments (event_id,giver,recipient) VALUES (1,?,?)', giver, recipient);
            await run("UPDATE events SET stage='live',revision=revision+1 WHERE id=1");
            break;
          }
          case '/api/admin/close':
            requireValue((await event()).stage === 'live', 'Only a live event can be closed.', 409);
            requireValue(body.confirm === 'CLOSE', 'Confirm that you want to close the event.');
            await run("UPDATE events SET stage='closed' WHERE id=1");
            break;
          case '/api/admin/reset':
            requireValue((await event()).stage !== 'draft', 'There is no draw to reset.', 409);
            requireValue(body.confirm === 'RESET DRAW', 'Type RESET DRAW to confirm.');
            await run('DELETE FROM assignments WHERE event_id=1');
            await run("UPDATE events SET stage='draft',revision=revision+1 WHERE id=1");
            break;
          default:
            throw new RequestError(404, 'Page not found.');
        }
        await audit(user, path.split('/').at(-1));
        return adminDashboard();
      });
    }
    const person = await activeParticipant(user);
    if (method === 'GET' && path === '/api/dashboard') return employeeDashboard(person);
    requireValue(method === 'POST', 'Page not found.', 404);
    return transaction(async () => {
      switch (path) {
        case '/api/wishlist': {
          requireValue((await event()).stage !== 'closed', 'This event is closed.', 409);
          const content = Object.fromEntries(wishlistFields.map(key => [key, string(body[key] ?? '', 500, 'wishlist entry', true)]));
          await run('INSERT INTO wishlists VALUES (?,?) ON CONFLICT(participant) DO UPDATE SET content=excluded.content', person.id, JSON.stringify(content));
          break;
        }
        case '/api/reveal': {
          requireValue((await event()).stage === 'live', 'The gift can be opened while the event is live.', 409);
          const result = await run('UPDATE assignments SET revealed_at=COALESCE(revealed_at,?) WHERE event_id=1 AND giver=?', Date.now(), person.id);
          requireValue(result.changes, 'Your gift has not arrived yet.', 409);
          break;
        }
        case '/api/progress':
        case '/api/question': {
          requireValue((await event()).stage === 'live', 'This event is not open.', 409);
          requireValue(await get('SELECT 1 FROM assignments WHERE event_id=1 AND giver=? AND revealed_at IS NOT NULL', person.id),
            'Open your gift first.', 409);
          if (path === '/api/progress') {
            requireValue(statuses.includes(body.status), 'Choose a valid gift status.');
            await run('INSERT INTO gift_progress VALUES (1,?,?) ON CONFLICT(event_id,giver) DO UPDATE SET status=excluded.status', person.id, body.status);
          } else {
            requireValue((await get('SELECT CAST(COUNT(*) AS INTEGER) AS n FROM messages WHERE event_id=1 AND giver=?', person.id)).n < 30,
              'You have reached the question limit for this event.', 429);
            await run('INSERT INTO messages (event_id,giver,question) VALUES (1,?,?)', person.id, string(body.question, 500, 'question'));
          }
          break;
        }
        case '/api/reply': {
          requireValue((await event()).stage === 'live', 'This event is not open.', 409);
          const result = await run(`UPDATE messages SET answer=? WHERE id=? AND event_id=1 AND answer IS NULL
            AND giver IN (SELECT giver FROM assignments WHERE event_id=1 AND recipient=?)`,
          string(body.answer, 500, 'reply'), id(body.id), person.id);
          requireValue(result.changes, 'That unanswered question is unavailable.', 404);
          break;
        }
        default:
          throw new RequestError(404, 'Page not found.');
      }
      return employeeDashboard(person);
    });
  }

  const documents = new Set(['/', '/login', '/signup', '/mission', '/admin']);
  const assets = new Map([
    ['/styles.css','text/css; charset=utf-8'],
    ['/app.js','text/javascript; charset=utf-8'],
    ['/libre-baskerville.ttf','font/ttf'],
    ['/petit-formal-script.ttf','font/ttf'],
    ['/pine-left.svg','image/svg+xml'],
    ['/pine-right.svg','image/svg+xml'],
    ['/garland.svg','image/svg+xml'],
    ['/ornament.svg','image/svg+xml']
  ]);
  const respond = async (request, response) => {
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('Referrer-Policy', 'no-referrer');
    response.setHeader('X-Frame-Options', 'DENY');
    response.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'; object-src 'none'");
    if (config.secure) response.setHeader('Strict-Transport-Security', 'max-age=31536000');
    response.setHeader('Cache-Control', 'no-store');
    try {
      const path = new URL(request.url, config.origin).pathname;
      if (path.startsWith('/api/')) {
        await db.ready;
        const payload = await handleApi(request, response, path);
        response.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        response.end(JSON.stringify(payload));
        return;
      }
      requireValue(request.method === 'GET' || request.method === 'HEAD', 'Method not supported.', 405);
      const isPage = documents.has(path);
      const type = isPage ? 'text/html; charset=utf-8' : assets.get(path);
      requireValue(type, 'Page not found.', 404);
      const file = await readFile(new URL(isPage ? 'index.html' : path.slice(1), assetRoot));
      response.writeHead(200, { 'Content-Type': type });
      response.end(request.method === 'HEAD' ? undefined : file);
    } catch (error) {
      const status = error instanceof RequestError ? error.status : error instanceof DrawError || error.name === 'CsvError' ? 400 : 500;
      if (status === 500) console.error('Unexpected Secret Santa request error:', error.code || error.name);
      response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
      response.end(JSON.stringify({ error: status === 500 ? 'Something went wrong. Please try again.' : error.message }));
    }
  };
  const server = createServer(respond);
  server.requestTimeout = 30_000;
  server.headersTimeout = 15_000;
  return {
    server, config, respond,
    get ready() { return db.ready; },
    async close() {
      clearInterval(maintenance);
      server.closeAllConnections();
      if (server.listening) await new Promise(resolveClose => server.close(resolveClose));
      await Promise.allSettled(pendingMail);
      await db.close();
    }
  };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const app = createApplication();
  await app.ready;
  app.server.listen(app.config.port, app.config.host, () => console.log(`Secret Santa is running at ${app.config.origin}`));
  for (const signal of ['SIGINT','SIGTERM']) process.once(signal, () => void app.close());
}
