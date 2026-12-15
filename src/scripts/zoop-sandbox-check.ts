/**
 * Read-only smoke test for Zoop sandbox credentials.
 *
 *   npm run zoop:check                    # reads .env.sandbox
 *   ENV_FILE=.env.other npm run zoop:check
 *
 * Zoop's docs don't say whether sandbox needs mTLS or an x-api-key, nor which
 * host serves it. This tries each combination against
 * GET /v1/marketplaces/:mid/sellers/:sellerId and reports which one answers,
 * so the right values can go into .env.sandbox. It only issues GETs and never
 * prints a credential.
 */
import * as fs from 'fs';
import * as https from 'https';
import * as dotenv from 'dotenv';
import axios from 'axios';

const envFile = process.env.ENV_FILE || '.env.sandbox';
if (!fs.existsSync(envFile)) {
  console.error(`${envFile} not found — copy .env.sandbox.example to ${envFile} and fill it in.`);
  process.exit(1);
}
const env = dotenv.parse(fs.readFileSync(envFile));

const required = ['ZOOP_MARKETPLACE_ID', 'ZOOP_PUBLISHABLE_KEY', 'ZOOP_SANDBOX_SELLER_ID'] as const;
const missing = required.filter((k) => !env[k]);
if (missing.length) {
  console.error(`Missing in ${envFile}: ${missing.join(', ')}`);
  process.exit(1);
}
if (env.ZOOP_SANDBOX === 'false') {
  console.error(`${envFile} has ZOOP_SANDBOX=false — refusing to run against what looks like production config.`);
  process.exit(1);
}

const mid = env.ZOOP_MARKETPLACE_ID;
const sellerId = env.ZOOP_SANDBOX_SELLER_ID;
const hosts = [...new Set([env.ZOOP_BASE_URL || 'https://payments.zoop.ws', 'https://api.zoop.ws'])];

let agent: https.Agent | undefined;
if (env.ZOOP_CERT_PATH && env.ZOOP_KEY_PATH) {
  agent = new https.Agent({ cert: fs.readFileSync(env.ZOOP_CERT_PATH), key: fs.readFileSync(env.ZOOP_KEY_PATH) });
}

type Variant = { label: string; headers: Record<string, string>; httpsAgent?: https.Agent };
const variants: Variant[] = [{ label: 'basic(ZPK)', headers: {} }];
if (env.ZOOP_X_API_KEY) variants.push({ label: 'basic(ZPK)+x-api-key', headers: { 'x-api-key': env.ZOOP_X_API_KEY } });
if (agent) {
  variants.push({
    label: 'basic(ZPK)+mTLS' + (env.ZOOP_X_API_KEY ? '+x-api-key' : ''),
    headers: env.ZOOP_X_API_KEY ? { 'x-api-key': env.ZOOP_X_API_KEY } : {},
    httpsAgent: agent,
  });
}

async function main() {
  console.log(`Checking seller ${sellerId.slice(0, 6)}… on marketplace ${mid.slice(0, 6)}… (env file: ${envFile})\n`);
  let ok = false;
  for (const host of hosts) {
    for (const v of variants) {
      try {
        const res = await axios.get(`${host}/v1/marketplaces/${mid}/sellers/${sellerId}`, {
          auth: { username: env.ZOOP_PUBLISHABLE_KEY, password: '' },
          headers: v.headers,
          httpsAgent: v.httpsAgent,
          timeout: 15_000,
          validateStatus: () => true,
        });
        const body = res.data as Record<string, unknown> & { error?: { category?: string; message?: string } };
        const detail = res.status === 200
          ? `seller status=${String(body.status)} type=${String(body.type)} name=${String(body.business_name ?? `${body.first_name ?? ''} ${body.last_name ?? ''}`).trim()}`
          : `${body?.error?.category ?? ''} ${body?.error?.message ?? ''}`.trim();
        console.log(`${res.status === 200 ? '✅' : '❌'} ${host}  ${v.label.padEnd(28)} HTTP ${res.status}  ${detail}`);
        if (res.status === 200) ok = true;
      } catch (err) {
        const e = err as { code?: string; message?: string };
        console.log(`❌ ${host}  ${v.label.padEnd(28)} ${e.code ?? ''} ${e.message ?? ''}`);
      }
    }
  }
  console.log(ok
    ? '\nAt least one combination works. Put that host in ZOOP_BASE_URL (if not payments.zoop.ws) and keep only the credentials it needed.'
    : '\nNo combination worked. Ask Zoop which host and auth (mTLS cert / x-api-key) the sandbox credentials require.');
  process.exit(ok ? 0 : 2);
}

void main();
