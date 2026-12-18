import { AsyncLocalStorage } from 'node:async_hooks';
import pg from 'pg';
import { eventDefaults } from './database.mjs';
import { initialRoster } from './roster.mjs';
import { emailVerificationSchema, participantSignupSchema, postgresSchema } from './postgres-schema.mjs';

export function openPostgresStore(connectionString, { seed, adminEmail }, suppliedPool) {
  const pool = suppliedPool ?? new pg.Pool({
    connectionString,
    max: 4,
    connectionTimeoutMillis: 15000,
    idleTimeoutMillis: 10000,
    allowExitOnIdle: true
  });
  pool.on?.('error', () => console.error('Secret Santa database connection interrupted.'));
  const active = new AsyncLocalStorage();
  const numberColumns = new Set(['n', 'invitedAt', 'revealed_at', 'expires_at', 'code_expires_at']);
  const rows = async (sql, params) => {
    let index = 0;
    const result = await (active.getStore() ?? pool).query(sql.replace(/\?/g, () => '$' + ++index), params);
    return result.rows.map(row => Object.fromEntries(Object.entries(row).map(([key, value]) =>
      [key, value != null && numberColumns.has(key) ? Number(value) : value])));
  };
  const get = async (sql, ...params) => (await rows(sql, params))[0];
  const all = (sql, ...params) => rows(sql, params);
  const run = async (sql, ...params) => {
    let index = 0;
    const result = await (active.getStore() ?? pool).query(sql.replace(/\?/g, () => '$' + ++index), params);
    return { changes: result.rowCount ?? result.affectedRows };
  };
  async function transaction(work) {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      // All state changes that span queries are serialized for this single-exchange app.
      await client.query('SELECT pg_advisory_xact_lock(229482601)');
      const result = await active.run(client, work);
      await client.query('COMMIT');
      return result;
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {});
      throw error;
    } finally {
      client.release();
    }
  }

  const initialize = () => transaction(async () => {
    await run('CREATE TABLE IF NOT EXISTS santa_schema_version (version integer PRIMARY KEY)');
    if (!await get('SELECT version FROM santa_schema_version WHERE version=1')) {
      await active.getStore().query(postgresSchema);
      await run('INSERT INTO events (id,title,exchange_at,budget,rules) VALUES (1,?,?,?,?)', ...eventDefaults);
      if (seed) {
        for (const [name, email] of initialRoster) {
          if (email) await run("INSERT INTO users VALUES (?, 'employee')", email);
          await run('INSERT INTO participants (name,email) VALUES (?,?)', name, email);
        }
      }
      await run('INSERT INTO santa_schema_version VALUES (1)');
    }
    if (!await get('SELECT version FROM santa_schema_version WHERE version=2')) {
      await active.getStore().query(emailVerificationSchema);
      await run('INSERT INTO santa_schema_version VALUES (2)');
    }
    if (!await get('SELECT version FROM santa_schema_version WHERE version=3')) {
      await active.getStore().query(participantSignupSchema);
      await run('INSERT INTO santa_schema_version VALUES (3)');
    }
    await run("DELETE FROM sessions WHERE email IN (SELECT email FROM users WHERE role='admin' AND email<>?)", adminEmail || '');
    await run("UPDATE users SET role='employee' WHERE role='admin' AND email<>?", adminEmail || '');
    if (adminEmail) await run("INSERT INTO users VALUES (?, 'admin') ON CONFLICT(email) DO UPDATE SET role='admin'", adminEmail);
  });
  let ready;
  return {
    get ready() {
      return ready ??= initialize().catch(error => {
        ready = undefined;
        throw error;
      });
    },
    get, all, run, transaction, close: () => pool.end()
  };
}
