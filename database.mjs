import { AsyncLocalStorage } from 'node:async_hooks';
import { DatabaseSync } from 'node:sqlite';
import { mkdirSync, readFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { initialRoster } from './roster.mjs';
import { emailVerificationSchema, participantSignupSchema } from './postgres-schema.mjs';

export const eventDefaults = [
  'Infinitica Secret Santa 2026', '2026-12-24T11:30:00.000Z', 1000,
  'Keep your recipient a secret.\nStay within the gift budget.\nWrap your gift and label it with your recipient’s name.\nBring your gift to the exchange.'
];

export function openDatabase(path, { seed = true, adminEmail } = {}) {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(path);
  db.exec('PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000; PRAGMA journal_mode = WAL');
  const get = (sql, ...params) => db.prepare(sql).get(...params);
  const all = (sql, ...params) => db.prepare(sql).all(...params);
  const run = (sql, ...params) => db.prepare(sql).run(...params);
  const transaction = callback => {
    db.exec('BEGIN IMMEDIATE');
    try {
      const result = callback();
      db.exec('COMMIT');
      return result;
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  };
  transaction(() => {
    if (get('PRAGMA user_version').user_version === 0) {
      db.exec(readFileSync(new URL('./migrations/001-initial.sql', import.meta.url), 'utf8'));
      run('INSERT INTO events (id,title,exchange_at,budget,rules) VALUES (1,?,?,?,?)',
        ...eventDefaults);
      if (seed) {
        for (const [name, email] of initialRoster) {
          if (email) run("INSERT INTO users VALUES (?, 'employee')", email);
          run('INSERT INTO participants (name,email) VALUES (?,?)', name, email);
        }
      }
      db.exec('PRAGMA user_version = 1');
    }
    if (get('PRAGMA user_version').user_version === 1) {
      db.exec(readFileSync(new URL('./migrations/002-participant-claims.sql', import.meta.url), 'utf8'));
      db.exec('PRAGMA user_version = 2');
    }
    if (get('PRAGMA user_version').user_version === 2) {
      db.exec(emailVerificationSchema);
      db.exec('PRAGMA user_version = 3');
    }
    if (get('PRAGMA user_version').user_version === 3) {
      db.exec(participantSignupSchema);
      db.exec('PRAGMA user_version = 4');
    }
    run("DELETE FROM sessions WHERE email IN (SELECT email FROM users WHERE role='admin' AND email<>?)", adminEmail || '');
    run("UPDATE users SET role='employee' WHERE role='admin' AND email<>?", adminEmail || '');
    if (adminEmail) run("INSERT INTO users VALUES (?, 'admin') ON CONFLICT(email) DO UPDATE SET role='admin'", adminEmail);
  });
  return { db, get, all, run, transaction };
}
export function openLocalStore(path, config) {
  const { db, get, all, run } = openDatabase(path, config);
  const active = new AsyncLocalStorage();
  let queue = Promise.resolve();
  function enqueue(work) {
    const result = queue.then(work);
    queue = result.catch(() => {});
    return result;
  }
  function query(work) {
    return active.getStore() ? work() : enqueue(work);
  }
  return {
    ready: Promise.resolve(),
    get: (...args) => query(() => get(...args)),
    all: (...args) => query(() => all(...args)),
    run: (...args) => query(() => run(...args)),
    transaction: work => enqueue(async () => {
      db.exec('BEGIN IMMEDIATE');
      try {
        const result = await active.run(true, work);
        db.exec('COMMIT');
        return result;
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
    }),
    close: () => enqueue(() => db.close())
  };
}
