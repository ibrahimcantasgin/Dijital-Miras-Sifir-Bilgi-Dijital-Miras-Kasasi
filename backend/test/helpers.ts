/** Test yardımcıları: dosya başına yalıtılmış veritabanı, ileri sarılabilir saat, bellek içi posta kutusu. */
import { randomBytes } from 'node:crypto';
import pg from 'pg';
import request from 'supertest';
import { inject } from 'vitest';
import { createClock, createMemoryMailer, processOutbox, runDailyScan, type MemoryMailer } from '@dm/background';
import { CONSENT_VERSION, type EmailTemplate } from '@dm/shared';
import { deriveForAccount, setKdfParams } from '@dm/crypto';
import { loadConfig } from '../src/config.js';
import { asPoolLike, createPool } from '../src/db.js';
import { buildDeps, createApp } from '../src/app.js';
import type { AppDeps } from '../src/context.js';

// Testlerde tarayıcı türetmesi hızlı parametrelerle (algoritma aynı)
setKdfParams({ iterations: 1, memorySize: 1024 });

export const PASSWORD = 'çok-gizli-ana-parola-123';

export interface TestEnv {
  url: string;
  dbName: string;
  pool: pg.Pool;
  deps: AppDeps;
  app: ReturnType<typeof createApp>;
  mailer: MemoryMailer;
  close(): Promise<void>;
  /** Saati ileri sarar */
  advanceDays(days: number): void;
  /** Önce e-posta kuyruğu, sonra günlük tarama, sonra tekrar kuyruk */
  runJobs(): Promise<void>;
  outbox(to: string, template?: EmailTemplate): Promise<{ template: string; vars: Record<string, string> }[]>;
}

export async function createTestEnv(opts: { schedulerRole?: boolean } = {}): Promise<TestEnv> {
  const base = inject('pgBaseUrl');
  const dbName = 't_' + randomBytes(6).toString('hex');
  const admin = new pg.Client({ connectionString: `${base}/postgres` });
  await admin.connect();
  await admin.query(`CREATE DATABASE ${dbName} TEMPLATE dm_template`);
  await admin.end();
  const url = `${base}/${dbName}`;
  const pool = createPool(url, 5);
  const schedPool = opts.schedulerRole ? createPool(url.replace('postgres:postgres@', 'sched_login:sched@'), 3) : null;
  const clock = createClock();
  clock.set(new Date('2026-01-05T09:00:00Z'));
  const mailer = createMemoryMailer();
  const config = { ...loadConfig({ NODE_ENV: 'test', DM_SERVER_ARGON2: 'fast', DM_DEV_TOOLS: '1', DATABASE_URL: url }), startJobs: false };
  const deps = buildDeps({ config, pool: asPoolLike(pool), schedulerPool: schedPool ? asPoolLike(schedPool) : undefined, clock, mailer });
  const app = createApp(deps);
  return {
    url,
    dbName,
    pool,
    deps,
    app,
    mailer,
    async close() {
      await pool.end();
      await schedPool?.end();
    },
    advanceDays(days: number) {
      clock.advance(days * 24 * 60 * 60 * 1000);
    },
    async runJobs() {
      await processOutbox(deps.outbox);
      await runDailyScan(deps.scheduler);
      await processOutbox(deps.outbox);
    },
    async outbox(to: string, template?: EmailTemplate) {
      const { rows } = await pool.query<{ template: string; vars: Record<string, string> }>(
        `SELECT template, vars FROM email_outbox WHERE to_email = $1 ${template ? 'AND template = $2' : ''} ORDER BY id`,
        template ? [to, template] : [to],
      );
      return rows;
    },
  };
}

export type Agent = ReturnType<typeof request.agent>;

/** Hesap oluşturur, e-postayı doğrular ve giriş yapar */
export async function registerOwner(env: TestEnv, email: string, password = PASSWORD): Promise<{ agent: Agent; authVerifier: string; kek: CryptoKey }> {
  const { authVerifier, kek } = await deriveForAccount(email, password);
  const agent = request.agent(env.app);
  await agent.post('/api/auth/register').send({ email, authVerifier, consentVersion: CONSENT_VERSION, consent: true }).expect(201);
  const { rows } = await env.pool.query<{ vars: { token: string } }>(
    `SELECT vars FROM email_outbox WHERE to_email = $1 AND template = 'EPOSTA_DOGRULAMA' ORDER BY id DESC LIMIT 1`,
    [email],
  );
  await agent.post('/api/auth/verify-email').send({ token: rows[0].vars.token }).expect(200);
  await agent.post('/api/auth/login').send({ email, authVerifier }).expect(200);
  return { agent, authVerifier, kek };
}

/** Portal (mirasçı/güvenilir kişi) OTP girişi */
export async function otpLogin(env: TestEnv, email: string): Promise<Agent> {
  const agent = request.agent(env.app);
  await agent.post('/api/auth/otp/request').send({ email }).expect(200);
  const { rows } = await env.pool.query<{ vars: { code: string } }>(
    `SELECT vars FROM email_outbox WHERE to_email = $1 AND template = 'OTP_KODU' ORDER BY id DESC LIMIT 1`,
    [email],
  );
  await agent.post('/api/auth/otp/verify').send({ email, code: rows[0].vars.code }).expect(200);
  return agent;
}

/** Saat ileri sarıldığında oturum hareketsizlikten kapanır; yeniden giriş */
export async function login(env: TestEnv, email: string, authVerifier: string): Promise<Agent> {
  const agent = request.agent(env.app);
  await agent.post('/api/auth/login').send({ email, authVerifier }).expect(200);
  return agent;
}
