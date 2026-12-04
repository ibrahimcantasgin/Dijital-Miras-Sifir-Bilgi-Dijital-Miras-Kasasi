/**
 * Zamanlayıcı ve e-posta kuyruğu: süreç ilk hatırlatma SMTP'ce KABUL EDİLİNCE başlar (FR-4.5.2–4.5.3),
 * geçici SMTP hatalarında 5/15/60 dk yeniden deneme, kalıcı hatada kayıt ve hassas değişkenlerin silinmesi.
 * Ayrıca anahtar yenileme (UC-06 A2) ve parola değişikliği.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { processOutbox } from '@dm/background';
import { ErrorCode } from '@dm/shared';
import {
  commitShare,
  decryptAsset,
  deriveForAccount,
  encryptAsset,
  generateVaultKey,
  sealText,
  splitKey,
  unwrapKey,
  wrapKey,
} from '@dm/crypto';
import { createTestEnv, login, PASSWORD, registerOwner, type Agent, type TestEnv } from './helpers.js';

let env: TestEnv;
beforeAll(async () => {
  env = await createTestEnv();
});
afterAll(async () => env.close());

const ASSET = { type: 'NOT' as const, title: 'Not', fields: { metin: 'gizli not' } };

/** HAZIR bir kasa kurar */
async function readyVault(agent: Agent, kek: CryptoKey, tag: string) {
  const key = await generateVaultKey();
  const v = await agent.post('/api/vaults').send({ nameEnc: await sealText('K', key), wrappedKey: await wrapKey(key, kek) }).expect(201);
  const id: string = v.body.id;
  await agent.post(`/api/vaults/${id}/assets`).set('Idempotency-Key', `varlik-${tag}-1`).send(await encryptAsset(ASSET, key)).expect(201);
  const h = await agent.post(`/api/vaults/${id}/heirs`).send({ email: `m-${tag}@ornek.com`, nameEnc: await sealText('M', key) }).expect(201);
  await agent.put(`/api/vaults/${id}/heirs/${h.body.id}/grant`).expect(200);
  const shares = await splitKey(key, 2, 2);
  const trustees = await Promise.all(
    shares.map(async (s, i) => ({ index: s.index, email: `g${i}-${tag}@ornek.com`, nameEnc: await sealText('G', key), commitment: await commitShare(s) })),
  );
  await agent.post(`/api/vaults/${id}/shares`).send({ keyVersion: 1, k: 2, trustees }).expect(201);
  for (const s of shares) await agent.post(`/api/vaults/${id}/shares/${s.index}/delivered`).expect(200);
  const d = await agent.get(`/api/vaults/${id}`).expect(200);
  expect(d.body.state).toBe('HAZIR');
  return { id, key, heirId: h.body.id as string };
}

describe('ilk hatırlatma ve SMTP kabulü', () => {
  it('SMTP 4xx: süreç başlamaz, 5 dk sonra yeniden denenir; süreç kabul anında başlar', async () => {
    const { agent, kek, authVerifier } = await registerOwner(env, 'smtp@ornek.com');
    const { id } = await readyVault(agent, kek, 'smtp');
    await processOutbox(env.deps.outbox); // kayıt/bilgilendirme iletileri
    env.advanceDays(91);
    env.mailer.failNext(451);
    await env.runJobs();
    let p = await env.pool.query(`SELECT * FROM liveness_processes WHERE vault_id = $1`, [id]);
    expect(p.rows).toHaveLength(0);
    const o = await env.pool.query(`SELECT status, attempts, last_code FROM email_outbox WHERE ref = $1`, ['liveness0:' + id]);
    expect(o.rows[0]).toMatchObject({ status: 'BEKLIYOR', attempts: 1, last_code: 451 });
    // Aynı gün tekrar tarama ikinci ilk hatırlatma kuyruğa koymaz
    await env.runJobs();
    expect((await env.pool.query(`SELECT count(*)::int AS n FROM email_outbox WHERE ref = $1`, ['liveness0:' + id])).rows[0].n).toBe(1);
    env.advanceDays(6 / (24 * 60));
    const acceptedAt = env.deps.clock.now();
    await processOutbox(env.deps.outbox);
    p = await env.pool.query(`SELECT state, started_at, ends_at FROM liveness_processes WHERE vault_id = $1`, [id]);
    expect(p.rows[0].state).toBe('SURUYOR');
    expect(Math.abs(new Date(p.rows[0].started_at).getTime() - acceptedAt.getTime())).toBeLessThan(1000);
    expect(new Date(p.rows[0].ends_at).getTime() - new Date(p.rows[0].started_at).getTime()).toBe(30 * 24 * 3600 * 1000);

    // Süreç açıkken aralık değiştirilemez
    const owner = await login(env, 'smtp@ornek.com', authVerifier);
    const r = await owner.put('/api/settings/interval').send({ intervalDays: 30 });
    expect(r.status).toBe(409);
    expect(r.body.kod).toBe(ErrorCode.SUREC_ACIK);
    // Onay süreci kapatır, kasa HAZIR'a döner
    await owner.post('/api/liveness/confirm').send({ authVerifier }).expect(200);
    const v = await owner.get(`/api/vaults/${id}`).expect(200);
    expect(v.body.state).toBe('HAZIR');
    await owner.put('/api/settings/interval').send({ intervalDays: 30 }).expect(200);
  });

  it('kalıcı SMTP hatası: ileti BAŞARISIZ, olay kaydedilir, doğrulama belirteci silinir', async () => {
    const { authVerifier } = await deriveForAccount('kalici@ornek.com', PASSWORD);
    const { default: request } = await import('supertest');
    await request(env.app).post('/api/auth/register').send({ email: 'kalici@ornek.com', authVerifier, consentVersion: 1, consent: true }).expect(201);
    env.mailer.failNext(550);
    await processOutbox(env.deps.outbox);
    const { rows } = await env.pool.query(`SELECT status, vars FROM email_outbox WHERE to_email = 'kalici@ornek.com'`);
    expect(rows[0].status).toBe('BASARISIZ');
    expect(rows[0].vars.token).toBeNull();
    const a = await env.pool.query(`SELECT count(*)::int AS n FROM audit_log WHERE event = 'EPOSTA_HATASI' AND result = 'REDDEDILDI'`);
    expect(a.rows[0].n).toBeGreaterThan(0);
  });
});

describe('anahtar yenileme ve parola değişikliği', () => {
  it('rekey: eski parçalar GEÇERSİZ, sürüm 2, varlık yeni anahtarla çözülür', async () => {
    const { agent, kek } = await registerOwner(env, 'rekey@ornek.com');
    const { id, heirId } = await readyVault(agent, kek, 'rekey');
    const newKey = await generateVaultKey();
    const assets = (await agent.get(`/api/vaults/${id}/assets`).expect(200)).body as { id: string }[];
    const shares = await splitKey(newKey, 2, 3);
    const trustees = await Promise.all(
      shares.map(async (s, i) => ({ index: s.index, email: `yeni${i}@ornek.com`, nameEnc: await sealText('Y', newKey), commitment: await commitShare(s) })),
    );
    const body = {
      newKeyVersion: 2,
      wrappedKey: await wrapKey(newKey, kek),
      nameEnc: await sealText('K2', newKey),
      k: 2,
      assets: await Promise.all(assets.map(async (a) => ({ id: a.id, ...(await encryptAsset(ASSET, newKey)) }))),
      heirs: [{ id: heirId, nameEnc: await sealText('M', newKey) }],
      trustees,
    };
    const stale = await agent.put(`/api/vaults/${id}/rekey`).send({ ...body, newKeyVersion: 3 });
    expect(stale.body.kod).toBe(ErrorCode.SURUM_UYUSMAZ);
    const missing = await agent.put(`/api/vaults/${id}/rekey`).send({ ...body, assets: [] });
    expect(missing.status).toBe(409);
    const r = await agent.put(`/api/vaults/${id}/rekey`).send(body).expect(200);
    expect(r.body.keyVersion).toBe(2);
    expect(r.body.state).toBe('TASLAK'); // yeni parçalar teslim edilene kadar
    const states = await env.pool.query(`SELECT key_version, state FROM shares WHERE vault_id = $1 ORDER BY key_version, idx`, [id]);
    expect(states.rows.filter((s) => s.key_version === 1).every((s) => s.state === 'GECERSIZ')).toBe(true);
    const v = (await agent.get(`/api/vaults/${id}`).expect(200)).body;
    const k2 = await unwrapKey(v.wrappedKey, kek);
    const a = (await agent.get(`/api/vaults/${id}/assets`).expect(200)).body[0];
    expect(await decryptAsset(a, k2)).toEqual(ASSET);
  });

  it('parola değişikliği: kasa anahtarları yeni KEK ile sarmalanır, eski doğrulayıcı geçersiz olur', async () => {
    const { agent, kek, authVerifier } = await registerOwner(env, 'parola@ornek.com');
    const key = await generateVaultKey();
    const v = await agent.post('/api/vaults').send({ nameEnc: await sealText('P', key), wrappedKey: await wrapKey(key, kek) }).expect(201);
    const next = await deriveForAccount('parola@ornek.com', 'yeni-ana-parola-456789');
    const partial = await agent.put('/api/account/password').send({ currentAuthVerifier: authVerifier, newAuthVerifier: next.authVerifier, vaultKeys: [] });
    expect(partial.status).toBe(400);
    await agent
      .put('/api/account/password')
      .send({ currentAuthVerifier: authVerifier, newAuthVerifier: next.authVerifier, vaultKeys: [{ vaultId: v.body.id, wrappedKey: await wrapKey(key, next.kek) }] })
      .expect(200);
    const { default: request } = await import('supertest');
    expect((await request(env.app).post('/api/auth/login').send({ email: 'parola@ornek.com', authVerifier })).status).toBe(401);
    const a2 = await login(env, 'parola@ornek.com', next.authVerifier);
    const d = (await a2.get(`/api/vaults/${v.body.id}`).expect(200)).body;
    await expect(unwrapKey(d.wrappedKey, next.kek)).resolves.toBeTruthy();
  });
});
