/**
 * Uçtan uca senaryo (gerçek tarayıcı kriptografisi ile): kasa → varlık → mirasçı → K/N parça → yaşam kanıtı
 * süreci → TALEBE AÇIK → talep → güvenilir kişi sunumları → ERİŞİME HAZIR → mirasçı tarayıcıda çözer.
 * Ardından sahip onay verince her şey iptal olur (BR-08).
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { ErrorCode, type ClaimPackage, type PortalOverview, type VaultDetail } from '@dm/shared';
import {
  combineShares,
  commitShare,
  decryptAsset,
  decryptShare,
  encryptAsset,
  encryptShareForClaim,
  generateClaimKeyPair,
  generateVaultKey,
  openText,
  sealText,
  splitKey,
  unwrapPrivateKey,
  wrapKey,
  wrapPrivateKey,
  type Share,
} from '@dm/crypto';
import { createTestEnv, login, otpLogin, registerOwner, type Agent, type TestEnv } from './helpers.js';

let env: TestEnv;
let owner: Agent;
let ownerVerifier: string;
let vaultKey: CryptoKey;
let vaultId: string;
let shares: Share[];
let commitments: string[];
let claimId: string;
let heir: Agent;
const HEIR = 'mirasci@ornek.com';
const TRUSTEES = ['guvenilir1@ornek.com', 'guvenilir2@ornek.com', 'guvenilir3@ornek.com'];
const SECRET = { type: 'HESAP' as const, title: 'Banka hesabı', fields: { kullanici: 'ali.veli', parola: 'Gizli-Banka-Parolasi-987' } };
const CLAIM_PW = 'talep-parolasi-çok-güçlü';

beforeAll(async () => {
  env = await createTestEnv({ schedulerRole: true });
  const reg = await registerOwner(env, 'sahip@ornek.com');
  owner = reg.agent;
  ownerVerifier = reg.authVerifier;
  vaultKey = await generateVaultKey();
  const created = await owner
    .post('/api/vaults')
    .send({ nameEnc: await sealText('Ailem için', vaultKey), wrappedKey: await wrapKey(vaultKey, reg.kek) })
    .expect(201);
  vaultId = created.body.id;
  expect(created.body.state).toBe('TASLAK');
});
afterAll(async () => env.close());

describe('kasa hazırlığı (UC-02..UC-06, BR-10)', () => {
  it('varlık şifreli eklenir; aynı Idempotency-Key ikinci kayıt oluşturmaz (FR-4.2.5)', async () => {
    const enc = await encryptAsset(SECRET, vaultKey);
    await owner.post(`/api/vaults/${vaultId}/assets`).set('Idempotency-Key', 'istek-anahtari-0001').send(enc).expect(201);
    await owner.post(`/api/vaults/${vaultId}/assets`).set('Idempotency-Key', 'istek-anahtari-0001').send(enc).expect(200);
    const list = await owner.get(`/api/vaults/${vaultId}/assets`).expect(200);
    expect(list.body).toHaveLength(1);
  });

  it('başka sahip kasaya erişemez ve ret kaydı yazılır', async () => {
    const other = await registerOwner(env, 'baskasi@ornek.com');
    const r = await other.agent.get(`/api/vaults/${vaultId}`);
    expect(r.status).toBe(403);
    const { rows } = await env.pool.query(`SELECT 1 FROM audit_log WHERE vault_id = $1 AND result = 'REDDEDILDI'`, [vaultId]);
    expect(rows.length).toBeGreaterThan(0);
  });

  it('mirasçı eklenir, yetki verilir; aynı e-posta ikinci kez eklenemez', async () => {
    const h = await owner.post(`/api/vaults/${vaultId}/heirs`).send({ email: HEIR, nameEnc: await sealText('Ayşe', vaultKey) }).expect(201);
    const dup = await owner.post(`/api/vaults/${vaultId}/heirs`).send({ email: HEIR, nameEnc: await sealText('Ayşe', vaultKey) });
    expect(dup.status).toBe(409);
    await owner.put(`/api/vaults/${vaultId}/heirs/${h.body.id}/grant`).expect(200);
    const mails = await env.outbox(HEIR, 'MIRASCI_BILGILENDIRME');
    expect(mails).toHaveLength(1);
  });

  it('2/3 parça oluşturulur; sunucuya yalnız taahhüt gider; teslimden sonra kasa HAZIR olur', async () => {
    shares = await splitKey(vaultKey, 2, 3);
    commitments = await Promise.all(shares.map((s) => commitShare(s)));
    const trustees = await Promise.all(
      shares.map(async (s, i) => ({ index: s.index, email: TRUSTEES[i], nameEnc: await sealText(`Kişi ${i + 1}`, vaultKey), commitment: commitments[i] })),
    );
    const bad = await owner.post(`/api/vaults/${vaultId}/shares`).send({ keyVersion: 1, k: 4, trustees });
    expect(bad.status).toBe(400);
    const d = await owner.post(`/api/vaults/${vaultId}/shares`).send({ keyVersion: 1, k: 2, trustees }).expect(201);
    expect((d.body as VaultDetail).state).toBe('TASLAK');
    for (const s of shares) await owner.post(`/api/vaults/${vaultId}/shares/${s.index}/delivered`).expect(200);
    const v = await owner.get(`/api/vaults/${vaultId}`).expect(200);
    expect(v.body.state).toBe('HAZIR');
    expect(v.body.k).toBe(2);
    expect(v.body.n).toBe(3);
  });

  it('veritabanında düz içerik veya parça değeri yoktur (sıfır bilgi)', async () => {
    const tables = ['vaults', 'assets', 'heirs', 'trustees', 'shares', 'audit_log', 'email_outbox'];
    for (const t of tables) {
      const { rows } = await env.pool.query(`SELECT coalesce(string_agg(row_to_json(x)::text, ''), '') AS j FROM ${t} x`);
      const dump: string = rows[0].j;
      expect(dump).not.toContain(SECRET.fields.parola);
      expect(dump).not.toContain('Banka hesabı');
      expect(dump).not.toContain('Ailem için');
      for (const s of shares) expect(dump).not.toContain(s.value);
    }
  });
});

describe('yaşam kanıtı ve onay süreci (UC-07, UC-08)', () => {
  it('süre dolmadan talep oluşturulamaz', async () => {
    heir = await otpLogin(env, HEIR);
    const kp = await generateClaimKeyPair();
    const r = await heir.post('/api/claims').send({ vaultId, publicKey: kp.publicKeyB64, wrappedPrivateKey: await wrapPrivateKey(kp.privateKey, CLAIM_PW) });
    expect(r.status).toBe(409);
    expect(r.body.kod).toBe(ErrorCode.MIRAS_SURECI_KAPALI);
  });

  it('aralık dolunca ilk hatırlatma SMTP kabulüyle süreci başlatır; kasa kilitlenir', async () => {
    env.advanceDays(91);
    await env.runJobs();
    owner = await login(env, 'sahip@ornek.com', ownerVerifier);
    const st = await owner.get('/api/liveness/status').expect(200);
    const v = st.body.vaults.find((x: { vaultId: string }) => x.vaultId === vaultId);
    expect(v.state).toBe('ONAY_SURECINDE');
    expect(v.process.state).toBe('SURUYOR');
    expect(v.process.stagesSent).toContain(0);
    // BR-09: kilitli kasada değişiklik yapılamaz
    const enc = await encryptAsset(SECRET, vaultKey);
    const locked = await owner.post(`/api/vaults/${vaultId}/assets`).set('Idempotency-Key', 'istek-anahtari-0002').send(enc);
    expect(locked.status).toBe(409);
    expect(locked.body.kod).toBe(ErrorCode.KASA_KILITLI);
  });

  it('kademeli hatırlatmalar 7/14/21/28. günde birer kez gider', async () => {
    for (let i = 0; i < 4; i++) {
      env.advanceDays(7);
      await env.runJobs();
      await env.runJobs();
    }
    const { rows } = await env.pool.query(`SELECT stage FROM reminders ORDER BY stage`);
    expect(rows.map((r) => r.stage)).toEqual([0, 7, 14, 21, 28]);
  });

  it('30 gün dolunca kasa TALEBE AÇIK olur ve yetkili mirasçı bilgilendirilir (FR-4.5.10)', async () => {
    env.advanceDays(3);
    await env.runJobs();
    owner = await login(env, 'sahip@ornek.com', ownerVerifier);
    const v = await owner.get(`/api/vaults/${vaultId}`).expect(200);
    expect(v.body.state).toBe('TALEBE_ACIK');
    expect(await env.outbox(HEIR, 'TALEBE_ACIK')).toHaveLength(1);
  });
});

describe('talep, parça sunumu ve görüntüleme (UC-09..UC-11, BR-07)', () => {
  it('yetkisiz kişi talep oluşturamaz; bildirim gitmez (FR-4.7.3)', async () => {
    const stranger = await otpLogin(env, 'guvenilir3@ornek.com');
    const kp = await generateClaimKeyPair();
    const r = await stranger.post('/api/claims').send({ vaultId, publicKey: kp.publicKeyB64, wrappedPrivateKey: await wrapPrivateKey(kp.privateKey, CLAIM_PW) });
    expect(r.status).toBe(403);
    expect(await env.outbox('sahip@ornek.com', 'TALEP_OLUSTURULDU_SAHIP')).toHaveLength(0);
  });

  it('mirasçı talep oluşturur; ikinci istek aynı talebi döndürür (FR-4.7.7)', async () => {
    heir = await otpLogin(env, HEIR);
    const kp = await generateClaimKeyPair();
    const body = { vaultId, publicKey: kp.publicKeyB64, wrappedPrivateKey: await wrapPrivateKey(kp.privateKey, CLAIM_PW) };
    const r = await heir.post('/api/claims').send(body).expect(201);
    claimId = r.body.id;
    expect(r.body).toMatchObject({ state: 'PARCA_BEKLIYOR', count: 0, k: 2 });
    const again = await heir.post('/api/claims').send(body).expect(200);
    expect(again.body.id).toBe(claimId);
    expect(await env.outbox('sahip@ornek.com', 'TALEP_OLUSTURULDU_SAHIP')).toHaveLength(1);
    for (const t of TRUSTEES) expect(await env.outbox(t, 'TALEP_OLUSTURULDU_GUVENILIR')).toHaveLength(1);
  });

  it('K’dan az parçayla paket verilmez', async () => {
    const r = await heir.get(`/api/claims/${claimId}/package`);
    expect(r.status).toBe(403);
    expect(r.body.kod).toBe(ErrorCode.ERISIM_KOSULLARI);
  });

  async function submit(agent: Agent, i: number, over: Partial<{ index: number; commitment: string; keyVersion: number }> = {}) {
    const ov = (await agent.get('/api/portal/vaults').expect(200)).body as PortalOverview;
    const c = ov.trustee.find((x) => x.claimId === claimId)!;
    return agent.post(`/api/claims/${claimId}/submissions`).send({
      index: over.index ?? shares[i].index,
      keyVersion: over.keyVersion ?? 1,
      commitment: over.commitment ?? commitments[i],
      encryptedShare: await encryptShareForClaim(shares[i].value, c.publicKey),
    });
  }

  it('güvenilir kişi kendi parçasını sunar; tekrar, başkasının indeksi, yanlış taahhüt ve eski sürüm reddedilir', async () => {
    const g1 = await otpLogin(env, TRUSTEES[0]);
    const ok = await submit(g1, 0);
    expect(ok.status).toBe(201);
    expect(ok.body.count).toBe(1);
    expect((await submit(g1, 0)).body.kod).toBe(ErrorCode.PARCA_TEKRAR);
    expect((await submit(g1, 0, { index: shares[1].index })).status).toBe(403);
    const g2 = await otpLogin(env, TRUSTEES[1]);
    const wrong = await submit(g2, 1, { commitment: 'a'.repeat(64) });
    expect(wrong.status).toBe(422);
    expect((await submit(g2, 1, { keyVersion: 2 })).body.kod).toBe(ErrorCode.PARCA_ESKI_SURUM);
    const { rows } = await env.pool.query(`SELECT count(*)::int AS n FROM audit_log WHERE event = 'PARCA_SUNUMU_RED'`);
    expect(rows[0].n).toBe(4);
  });

  it('K’ya ulaşınca ERİŞİME HAZIR; mirasçı paketi tarayıcıda çözer ve varlığı görür', async () => {
    const g2 = await otpLogin(env, TRUSTEES[1]);
    const r = await submit(g2, 1);
    expect(r.body.state).toBe('ERISIME_HAZIR');
    expect(await env.outbox(HEIR, 'ERISIME_HAZIR')).toHaveLength(1);

    const pkg = (await heir.get(`/api/claims/${claimId}/package`).expect(200)).body as ClaimPackage;
    expect(pkg.submissions).toHaveLength(2);
    const priv = await unwrapPrivateKey(pkg.wrappedPrivateKey, CLAIM_PW);
    const plain: string[] = [];
    for (const s of pkg.submissions) {
      const v = await decryptShare(s.encryptedShare, priv);
      expect(await commitShare(v)).toBe(s.commitment); // FR-4.9.4
      plain.push(v);
    }
    const key = await combineShares(plain);
    expect(await openText(pkg.nameEnc, key)).toBe('Ailem için');
    const asset = await decryptAsset(pkg.assets[0], key);
    expect(asset).toEqual(SECRET);
    // İlk görüntülemede sahibe bir kez bildirim
    await heir.get(`/api/claims/${claimId}/package`).expect(200);
    expect(await env.outbox('sahip@ornek.com', 'ILK_GORUNTULEME')).toHaveLength(1);
  });

  it('güvenilir kişi paketi alamaz (yalnız talep sahibi)', async () => {
    const g1 = await otpLogin(env, TRUSTEES[0]);
    expect((await g1.get(`/api/claims/${claimId}/package`)).status).toBe(403);
  });

  it('dışlanan parça sayıyı K altına düşürürse talep PARÇA BEKLİYOR olur (FR-4.9.6)', async () => {
    const r = await heir.post(`/api/claims/${claimId}/excluded`).send({ indices: [shares[1].index] }).expect(200);
    expect(r.body).toMatchObject({ state: 'PARCA_BEKLIYOR', count: 1 });
    const g3 = await otpLogin(env, TRUSTEES[2]);
    const s = await submit(g3, 2);
    expect(s.body.state).toBe('ERISIME_HAZIR');
  });
});

describe('sahip onayı her şeyi durdurur (BR-08, FR-4.5.8–4.5.9)', () => {
  it('yanlış parola ile onay reddedilir', async () => {
    const r = await owner.post('/api/liveness/confirm').send({ authVerifier: Buffer.alloc(32, 7).toString('base64') });
    expect(r.status).toBe(401);
  });

  it('onay: süreç iptal, kasa HAZIR, talep İPTAL, sunumlar silinir, erişim kapanır', async () => {
    await owner.post('/api/liveness/confirm').send({ authVerifier: ownerVerifier }).expect(200);
    const v = await owner.get(`/api/vaults/${vaultId}`).expect(200);
    expect(v.body.state).toBe('HAZIR');
    const { rows } = await env.pool.query(`SELECT state FROM claims WHERE id = $1`, [claimId]);
    expect(rows[0].state).toBe('IPTAL');
    const subs = await env.pool.query(`SELECT count(*)::int AS n FROM share_submissions WHERE claim_id = $1`, [claimId]);
    expect(subs.rows[0].n).toBe(0);
    const pkg = await heir.get(`/api/claims/${claimId}/package`);
    expect(pkg.status).toBe(403);
    expect(await env.outbox(HEIR, 'SUREC_DURDURULDU')).toHaveLength(1);
  });

  it('denetim günlüğü değiştirilemez (Dİ-6.1.5)', async () => {
    await expect(env.pool.query(`UPDATE audit_log SET result = 'BASARILI'`)).rejects.toThrow();
    await expect(env.pool.query(`DELETE FROM audit_log`)).rejects.toThrow();
  });
});

describe('roller ve yönetici (UC-12)', () => {
  it('sahip yönetici uçlarına, mirasçı sahip uçlarına erişemez', async () => {
    expect((await owner.get('/api/admin/audit')).status).toBe(403);
    expect((await heir.get('/api/vaults')).status).toBe(403);
    expect((await request(env.app).get('/api/vaults')).status).toBe(401);
  });

  it('yönetici denetim günlüğünü süzerek okur; kayıtlarda e-posta yoktur', async () => {
    const { deriveForAccount } = await import('@dm/crypto');
    const { hashVerifier } = await import('../src/auth/hash.js');
    const { authVerifier } = await deriveForAccount('yonetici@ornek.com', 'yonetici-parolasi-1234');
    await env.pool.query(
      `INSERT INTO users (email, role, state, verifier_hash, last_proof_at, created_at) VALUES ('yonetici@ornek.com', 'YONETICI', 'ETKIN', $1, now(), now())`,
      [await hashVerifier(authVerifier, env.deps.config.argon2)],
    );
    const admin = request.agent(env.app);
    await admin.post('/api/auth/login').send({ email: 'yonetici@ornek.com', authVerifier }).expect(200);
    const all = await admin.get('/api/admin/audit').expect(200);
    expect(all.body.pageSize).toBe(50);
    expect(all.body.total).toBeGreaterThan(20);
    const f = await admin.get('/api/admin/audit').query({ event: 'PARCA_SUNUMU_RED', vaultId }).expect(200);
    expect(f.body.total).toBe(4);
    expect(f.body.items.every((i: { reason: string }) => i.reason)).toBe(true);
    expect(JSON.stringify(all.body)).not.toContain('@ornek.com');
  });
});

describe('zamanlayıcı en az yetki (FR-4.5.11)', () => {
  it('dm_scheduler varlık ve parça sunumu tablolarını okuyamaz', async () => {
    const pg = (await import('pg')).default;
    const c = new pg.Client({ connectionString: env.url.replace('postgres:postgres@', 'sched_login:sched@') });
    await c.connect();
    try {
      await expect(c.query('SELECT * FROM assets')).rejects.toThrow(/permission denied/);
      await expect(c.query('SELECT * FROM share_submissions')).rejects.toThrow(/permission denied/);
      await expect(c.query('SELECT verifier_hash FROM users')).rejects.toThrow(/permission denied/);
      await expect(c.query(`UPDATE audit_log SET result = 'X'`)).rejects.toThrow();
    } finally {
      await c.end();
    }
  });
});
