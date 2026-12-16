import { getConnectionString } from '@netlify/database';
import { createApplication } from '../../server.mjs';

let hostedApp;
const requiredEnv = ['APP_ORIGIN', 'ADMIN_EMAIL', 'MAIL_MODE', 'OTP_SECRET'];

export async function respondFromNetlify(app, request, context) {
  const input = {
    method: request.method,
    url: request.url,
    socket: { remoteAddress: context.ip || 'unknown' },
    headers: Object.fromEntries(request.headers.entries()),
    async *[Symbol.asyncIterator]() {
      if (!request.body) return;
      for await (const chunk of request.body) yield Buffer.from(chunk);
    }
  };
  let status = 200;
  const headers = new Headers();
  let body;
  await app.respond(input, {
    setHeader(name, value) { headers.set(name, value); },
    writeHead(code, values) {
      status = code;
      for (const [name, value] of Object.entries(values)) headers.set(name, value);
    },
    end(value) { body = value; }
  });
  return new Response(body ?? null, { status, headers });
}

export default async function handler(request, context) {
  let stage = 'request';
  try {
    if (!hostedApp) {
      const env = process.env;
      stage = 'configuration';
      const keys = env.MAIL_MODE === 'gmail' ? [...requiredEnv, 'GMAIL_USER', 'GMAIL_APP_PASSWORD'] : requiredEnv;
      const missing = keys.filter(key => !env[key]);
      if (missing.length) {
        console.error('Missing Secret Santa function configuration:', missing.join(', '));
        throw new Error('Incomplete function configuration');
      }
      stage = 'database discovery';
      const databaseUrl = env.DATABASE_URL || env.NETLIFY_DATABASE_URL || await getConnectionString();
      stage = 'application startup';
      hostedApp = createApplication({ ...env, DATABASE_URL: databaseUrl, NODE_ENV: 'production' });
    }
    stage = 'request';
    return await respondFromNetlify(hostedApp, request, context);
  } catch (error) {
    console.error(`Secret Santa ${stage} failed:`, error.code || error.name);
    return Response.json({ error: 'The exchange is temporarily unavailable.' }, {
      status: 503, headers: { 'Cache-Control': 'no-store' }
    });
  }
}

export const config = { path: '/api/*' };
