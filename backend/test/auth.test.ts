import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { CONSENT_VERSION, ErrorCode } from '@dm/shared';
import { deriveForAccount } from '@dm/crypto';
import { createTestEnv, PASSWORD, registerOwner, type TestEnv } from './helpers.js';

let env: TestEnv;
beforeAll(async () => {
  env = await createTestEnv();
});
afterAll(async () => env.close());

describe('UC-01 hesap ve giriş', () => {
  it('rıza olmadan kayıt reddedilir (FR-4.1.1)', async () => {
    const { authVerifier } = await deriveForAccount('a@ornek.com', PASSWORD);
    const r = await request(env.app).post('/api/auth/register').send({ email: 'a@ornek.com', authVerifier, consentVersion: CONSENT_VERSION, consent: false });
    expect(r.status).toBe(400);
  });

  it('kayıt, doğrulama ve giriş; ana parola sunucuya gitmez', async () => {
    const { agent } = await registerOwner(env, 'sahip@ornek.com');
    const me = await agent.get('/api/auth/me').expect(200);
    expect(me.body).toMatchObject({ role: 'SAHIP', email: 'sahip@ornek.com', consentRequired: false });
    const { rows } = await env.pool.query(`SELECT verifier_hash FROM users WHERE email = 'sahip@ornek.com'`);
    expect(rows[0].verifier_hash).toMatch(/^\$argon2id\$/);
    // veritabanında parolanın kendisi hiçbir yerde yok
    const dump = await env.pool.query(`SELECT row_to_json(u)::text AS j FROM users u`);
    expect(dump.rows.map((r) => r.j).join()).not.toContain(PASSWORD);
  });

  it('kayıtlı e-postayla ikinci kayıt aynı yanıtı verir ve hesap oluşturmaz (UC-01 A2)', async () => {
    const { authVerifier } = await deriveForAccount('sahip@ornek.com', 'baska-bir-parola-xyz');
    await request(env.app)
      .post('/api/auth/register')
      .send({ email: 'Sahip@Ornek.com', authVerifier, consentVersion: CONSENT_VERSION, consent: true })
      .expect(201);
    const { rows } = await env.pool.query(`SELECT count(*)::int AS n FROM users WHERE email = 'sahip@ornek.com'`);
    expect(rows[0].n).toBe(1);
  });

  it('doğrulanmamış hesap giriş yapamaz', async () => {
    const { authVerifier } = await deriveForAccount('dogrulanmamis@ornek.com', PASSWORD);
    await request(env.app).post('/api/auth/register').send({ email: 'dogrulanmamis@ornek.com', authVerifier, consentVersion: CONSENT_VERSION, consent: true });
    const r = await request(env.app).post('/api/auth/login').send({ email: 'dogrulanmamis@ornek.com', authVerifier });
    expect(r.status).toBe(403);
    expect(r.body.kod).toBe(ErrorCode.EPOSTA_DOGRULANMAMIS);
  });

  it('15 dakikada 5 hatalı denemeden sonra giriş kilitlenir (FR-4.1.5)', async () => {
    await registerOwner(env, 'kilit@ornek.com');
    const wrong = (await deriveForAccount('kilit@ornek.com', 'yanlis-parola-123456')).authVerifier;
    for (let i = 0; i < 5; i++) {
      const r = await request(env.app).post('/api/auth/login').send({ email: 'kilit@ornek.com', authVerifier: wrong });
      expect(r.status).toBe(401);
      expect(r.body).toEqual({ kod: ErrorCode.GIRIS_HATALI, mesaj: expect.any(String), olayNo: expect.any(String) });
    }
    const right = (await deriveForAccount('kilit@ornek.com', PASSWORD)).authVerifier;
    const locked = await request(env.app).post('/api/auth/login').send({ email: 'kilit@ornek.com', authVerifier: right });
    expect(locked.status).toBe(429);
    env.advanceDays(1 / 48); // 30 dakika
    await request(env.app).post('/api/auth/login').send({ email: 'kilit@ornek.com', authVerifier: right }).expect(200);
  });

  it('hareketsiz oturum 30 dakikada kapanır (NFR-5.2.1)', async () => {
    const { agent } = await registerOwner(env, 'oturum@ornek.com');
    await agent.get('/api/auth/me').expect(200);
    env.advanceDays(31 / (24 * 60));
    await agent.get('/api/auth/me').expect(401);
  });

  it('oturum çerezi HttpOnly ve SameSite=Strict', async () => {
    const { authVerifier } = await deriveForAccount('oturum@ornek.com', PASSWORD);
    const r = await request(env.app).post('/api/auth/login').send({ email: 'oturum@ornek.com', authVerifier }).expect(200);
    const cookie = String(r.headers['set-cookie']);
    expect(cookie).toContain('HttpOnly');
    expect(cookie).toContain('SameSite=Strict');
  });

  it('OpenAPI dışı gövde 400, bilinmeyen yol 404 döner; yanıtta yığın izi yoktur', async () => {
    const bad = await request(env.app).post('/api/auth/login').send({ email: 'x@ornek.com', authVerifier: 'abc', fazla: 1 });
    expect(bad.status).toBe(400);
    expect(JSON.stringify(bad.body)).not.toMatch(/at .*\.ts/);
    const nf = await request(env.app).get('/api/yok');
    expect(nf.status).toBe(404);
  });

  it('güvenlik başlıkları (CSP, nosniff, frame) gönderilir', async () => {
    const r = await request(env.app).get('/api/consent').expect(200);
    expect(r.headers['content-security-policy']).toContain("frame-ancestors 'none'");
    expect(r.headers['x-content-type-options']).toBe('nosniff');
    expect(r.headers['x-frame-options']).toBe('DENY');
    expect(r.body.version).toBe(CONSENT_VERSION);
  });
});
