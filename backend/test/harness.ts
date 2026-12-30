/**
 * Test ortamı: geçici veritabanı, gerçek HTTP sunucusu, bellek içi posta kutusu ve ileri sarılabilir saat.
 * API dm_app, zamanlayıcı dm_scheduler üyesi kullanıcıyla bağlanır; böylece 004/005'teki yetkiler de sınanır.
 * Kriptografi gerçek @dm/crypto modülüdür; yalnız Argon2id maliyeti düşürülür.
 */
import { randomBytes } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import pg from 'pg';
import { createClock, createMemoryMailer, processOutbox, runDailyScan, DAY_MS } from '@dm/background';
import {
  combineShares,
  commitShare,
  decryptAsset,
  decryptShare,
  deriveForAccount,
  encryptAsset,
  encryptShareForClaim,
  generateClaimKeyPair,
  generateVaultKey,
  importReleasedKey,
  sealForRelease,
  sealText,
  setKdfParams,
  splitKey,
  unwrapPrivateKey,
  wrapKey,
  wrapPrivateKey,
  type Share,
} from '@dm/crypto';
import { PRIVACY_NOTICE_VERSION, type HeirPackage, type ClaimDto, type ClaimPackage, type PortalOverview, type VaultDetail } from '@dm/shared';
import { buildDeps, createApp } from '../src/app.js';
import { hashVerifier } from '../src/auth/hash.js';
import { loadConfig } from '../src/config.js';
import { asPoolLike, createPool } from '../src/db.js';
import { migrate } from '../src/migrate.js';
import { TEST_URL } from './globalSetup.js';

setKdfParams({ iterations: 1, memorySize: 1024, parallelism: 1 });

export const PASSWORD = 'deneme-parolasi-123';
export const CLAIM_PASSWORD = 'talep-parolasi-123';
export const MARKER = 'GIZLI-ISARET-7f3a91';
export const PDF = Buffer.from('%PDF-1.4\nPDF-ISARET-55aa ORNEKTIR GECERSIZDIR\n%%EOF');
export const HOUR = 3600 * 1000;
export const DAY = DAY_MS;

export interface Res<T = any> {
  status: number;
  body: T;
  headers: Headers;
}
export interface Client {
  email: string;
  get<T = any>(path: string): Promise<Res<T>>;
  post<T = any>(path: string, body?: unknown): Promise<Res<T>>;
  put<T = any>(path: string, body?: unknown, headers?: Record<string, string>): Promise<Res<T>>;
  del<T = any>(path: string): Promise<Res<T>>;
}
export interface TestVault {
  id: string;
  key: CryptoKey;
  shares: Share[];
  k: number;
  trustees: string[];
  heirIds: Record<string, string>;
}

export async function createHarness() {
  const name = `dm_test_${randomBytes(6).toString('hex')}`;
  const at = (user?: string) => {
    const u = new URL(TEST_URL);
    u.pathname = `/${name}`;
    if (user) {
      u.username = user;
      u.password = 'dm_test';
    }
    return u.toString();
  };
  const root = new pg.Client({ connectionString: TEST_URL });
  await root.connect();
  await root.query(`CREATE DATABASE ${name} ENCODING 'UTF8' TEMPLATE template0`);
  await migrate(at());

  const db = createPool(at(), 3);
  const appPool = createPool(at('dm_test_app'), 10);
  const schedPool = createPool(at('dm_test_scheduler'), 4);
  const clock = createClock();
  clock.set(new Date('2026-06-01T09:00:00Z'));
  const mailer = createMemoryMailer();
  // Testlerin varsayılanı kalıcı kuraldır (yalnız PDF); geçici ayar kendi testinde açılır
  const config = { ...loadConfig(), acceptAnyCertFile: false };
  const deps = buildDeps({ config, pool: asPoolLike(appPool), schedulerPool: asPoolLike(schedPool), clock, mailer });
  const server = createApp(deps).listen(0);
  await new Promise((r) => server.once('listening', r));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;

  function client(email: string): Client {
    let cookie = '';
    const call = async (method: string, path: string, body?: unknown, headers: Record<string, string> = {}): Promise<Res> => {
      const r = await fetch(base + path, {
        method,
        headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...(cookie ? { cookie } : {}), ...headers },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      const set = r.headers.get('set-cookie');
      if (set) cookie = set.split(';')[0];
      const json = r.headers.get('content-type')?.includes('json');
      return { status: r.status, headers: r.headers, body: json ? await r.json() : Buffer.from(await r.arrayBuffer()) };
    };
    return {
      email,
      get: (p) => call('GET', p),
      post: (p, b, h?: Record<string, string>) => call('POST', p, b, h),
      put: (p, b, h) => call('PUT', p, b, h),
      del: (p) => call('DELETE', p),
    } as Client;
  }

  const sendMail = async () => {
    while (await processOutbox(deps.outbox, 200)) {
      /* kuyruk boşalana kadar */
    }
  };
  const mailsTo = (to: string, subject?: RegExp) => mailer.sent.filter((m) => m.to === to && (!subject || subject.test(m.subject)));

  const login = async (email: string): Promise<Client> => {
    const c = client(email);
    const { authVerifier } = await deriveForAccount(email, PASSWORD);
    const r = await c.post('/auth/login', { email, authVerifier });
    if (r.status !== 200) throw new Error(`giriş ${r.status} ${JSON.stringify(r.body)}`);
    return c;
  };

  const owner = async (email: string, fullName = 'Mehmet Yılmaz', birthDate = '1950-03-04') => {
    const c = client(email);
    const { authVerifier, kek } = await deriveForAccount(email, PASSWORD);
    const r = await c.post('/auth/register', { email, authVerifier, fullName, birthDate, noticeRead: true, noticeVersion: PRIVACY_NOTICE_VERSION });
    if (r.status !== 201) throw new Error(`kayıt ${r.status} ${JSON.stringify(r.body)}`);
    await sendMail();
    const token = /token=([^\s]+)/.exec(mailsTo(email)[0].text)![1];
    await c.post('/auth/verify-email', { token: decodeURIComponent(token) });
    return { client: await login(email), kek, email };
  };

  const admin = async (email = 'yonetici@ornek.com') => {
    const { authVerifier } = await deriveForAccount(email, PASSWORD);
    await db.query(
      `INSERT INTO users (email, role, state, verifier_hash, last_proof_at, created_at) VALUES ($1, 'YONETICI', 'ETKIN', $2, now(), now())`,
      [email, await hashVerifier(authVerifier, deps.config.argon2)],
    );
    return login(email);
  };

  const portal = async (email: string, readNotice = true): Promise<Client> => {
    const c = client(email);
    await c.post('/auth/otp/request', { email });
    await sendMail();
    const code = /kodunuz: (\d{6})/.exec(mailsTo(email, /giriş kodunuz/).at(-1)!.text)![1];
    const r = await c.post('/auth/otp/verify', { email, code });
    if (r.status !== 200) throw new Error(`portal ${r.status}`);
    if (readNotice && r.body.noticeRequired) await c.post('/account/privacy-notice', { version: PRIVACY_NOTICE_VERSION, read: true });
    return c;
  };

  const trusteeInputs = async (key: CryptoKey, shares: Share[], emails: string[]) =>
    Promise.all(
      shares.map(async (s, i) => ({
        index: s.index,
        email: emails[i],
        fullName: `Güvenilir ${'ABCDEFGHIJ'[i]}`,
        phone: i === 0 ? '+90 555 000 00 01' : null,
        nameEnc: await sealText(`Güvenilir ${i}`, key),
        commitment: await commitShare(s),
      })),
    );

  /** Uçtan uca hazır kasa: varlık, yetkili mirasçılar, dağıtılmış parçalar */
  const vault = async (
    o: Awaited<ReturnType<typeof owner>>,
    opts: { heirs: string[]; trustees: string[]; k?: number; deliver?: boolean; legacy?: boolean },
  ): Promise<TestVault> => {
    const { client: c, kek } = o;
    const k = opts.k ?? 2;
    const key = await generateVaultKey();
    const v = await c.post<{ id: string }>('/vaults', {
      nameEnc: await sealText('Kasa', key),
      wrappedKey: await wrapKey(key, kek),
      releaseKey: await sealForRelease(key, await deps.releaseKeys.publicKey()),
    });
    const id = v.body.id;
    // Belge yolu eklenmeden önce oluşturulmuş kasa
    if (opts.legacy) await db.query(`UPDATE vaults SET release_key = NULL WHERE id = $1`, [id]);
    const asset = await encryptAsset({ type: 'NOT', title: 'Not', fields: { Metin: MARKER } }, key);
    await (c.post as any)(`/vaults/${id}/assets`, asset, { 'Idempotency-Key': `anahtar-${id}` });
    const heirIds: Record<string, string> = {};
    for (const email of opts.heirs) {
      const h = await c.post<{ id: string }>(`/vaults/${id}/heirs`, { email, nameEnc: await sealText('Mirasçı', key) });
      heirIds[email] = h.body.id;
      await c.put(`/vaults/${id}/heirs/${h.body.id}/grant`);
    }
    if (!opts.trustees.length) return { id, key, shares: [], k, trustees: [], heirIds };
    const shares = await splitKey(key, k, opts.trustees.length);
    const d = await c.post(`/vaults/${id}/shares`, { keyVersion: 1, k, trustees: await trusteeInputs(key, shares, opts.trustees) });
    if (d.status !== 201) throw new Error(`parça ${d.status} ${JSON.stringify(d.body)}`);
    if (opts.deliver !== false) for (const s of shares) await c.post(`/vaults/${id}/shares/${s.index}/delivered`, { handedOver: true });
    await sendMail();
    return { id, key, shares, k, trustees: opts.trustees, heirIds };
  };

  const state = async (id: string) => (await db.query<{ state: string }>('SELECT state FROM vaults WHERE id = $1', [id])).rows[0].state;

  const certificate = (over: Record<string, unknown> = {}) => ({
    applicantName: 'Ayşe Yılmaz',
    applicantPhone: '+90 555 111 22 33',
    barcode: 'ORNEK-000001',
    deathDate: '2026-05-20',
    document: PDF.toString('base64'),
    confirmed: true,
    ...over,
  });
  const submitCertificate = (heir: Client, vaultId: string, over = {}) => heir.post(`/portal/vaults/${vaultId}/death-certificate`, certificate(over));
  const pendingId = async (vaultId: string) =>
    (await db.query<{ id: string }>(`SELECT id FROM death_certificates WHERE owner_id = (SELECT owner_id FROM vaults WHERE id = $1) AND state = 'INCELEMEDE'`, [vaultId])).rows[0].id;
  const approve = async (adm: Client, vaultId: string) =>
    adm.post(`/admin/death-certificates/${await pendingId(vaultId)}/decision`, { decision: 'ONAYLA', barcodeVerified: true, identityMatched: true });

  const claim = async (heir: Client, vaultId: string): Promise<Res<ClaimDto>> => {
    const kp = await generateClaimKeyPair();
    return heir.post('/claims', { vaultId, publicKey: kp.publicKeyB64, wrappedPrivateKey: await wrapPrivateKey(kp.privateKey, CLAIM_PASSWORD) });
  };

  /** Güvenilir kişi sayfasının yaptığı iş: tek kod, o kasadaki sunulmamış her açık talep */
  const submitCode = async (t: Client, v: TestVault): Promise<Res<ClaimDto>[]> => {
    const share = v.shares[v.trustees.indexOf(t.email)];
    const { body } = await t.get<PortalOverview>('/portal/vaults');
    const out: Res<ClaimDto>[] = [];
    for (const c of body.trustee) {
      if (c.vaultId !== v.id || c.state !== 'PARCA_BEKLIYOR' || c.submittedIndices.includes(share.index)) continue;
      out.push(
        await t.post(`/claims/${c.claimId}/submissions`, {
          index: share.index,
          keyVersion: c.keyVersion,
          commitment: await commitShare(share),
          encryptedShare: await encryptShareForClaim(share.value, c.publicKey),
        }),
      );
    }
    return out;
  };

  const readContent = async (heir: Client, claimId: string): Promise<string> => {
    const { body, status } = await heir.get<ClaimPackage>(`/claims/${claimId}/package`);
    if (status !== 200) throw new Error(`paket ${status}`);
    const priv = await unwrapPrivateKey(body.wrappedPrivateKey, CLAIM_PASSWORD);
    const key = await combineShares(await Promise.all(body.submissions.map((s) => decryptShare(s.encryptedShare, priv))));
    return (await decryptAsset(body.assets[0], key)).fields.Metin;
  };

  const readDirect = async (heir: Client, vaultId: string): Promise<string[]> => {
    const { body, status } = await heir.get<HeirPackage>(`/portal/vaults/${vaultId}/heir-package`);
    if (status !== 200) throw new Error(`paket ${status} ${(body as any).kod}`);
    const key = await importReleasedKey(body.vaultKey);
    return Promise.all(body.assets.map(async (a) => (await decryptAsset(a, key)).fields.Metin));
  };

  const confirmAlive = async (o: { email: string }) => {
    const c = await login(o.email);
    const { authVerifier } = await deriveForAccount(o.email, PASSWORD);
    return c.post('/liveness/confirm', { authVerifier });
  };

  const jobs = async () => {
    await sendMail();
    const r = await runDailyScan(deps.scheduler);
    await sendMail();
    return r;
  };

  const close = async () => {
    await new Promise((r) => server.close(r));
    await Promise.all([db.end(), appPool.end(), schedPool.end()]);
    await root.query(`DROP DATABASE ${name} WITH (FORCE)`);
    await root.end();
  };

  return {
    db, deps, clock, mailer, base, client, login, owner, admin, portal, vault, trusteeInputs, state, submitCertificate, pendingId, approve, claim,
    submitCode, readContent, readDirect, certificate, confirmAlive, jobs, sendMail, mailsTo, close,
    detail: async (o: { client: Client }, id: string) => (await o.client.get<VaultDetail>(`/vaults/${id}`)).body,
  };
}
export type Harness = Awaited<ReturnType<typeof createHarness>>;
