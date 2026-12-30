/**
 * Örnek veri: iki sahip (Mehmet, Selin), bir yönetici, mirasçılar ve güvenilir kişiler. Ayşe, Mehmet'in mirasçısı ve
 * Selin'in güvenilir kişisidir. Kullanım (kök klasörde): npm run seed:demo
 *
 * Veriler gerçek API uçlarından, gerçek kriptografiyle oluşturulur; kasalar HAZIR durumda biter. Rastgele üretilen
 * parolalar, parça kartları ve deneme PDF'i yalnız `gelistirme/` klasörüne yazılır (.gitignore içindedir).
 */
import 'dotenv/config';
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { clock, createMemoryMailer } from '@dm/background';
import { commitShare, deriveForAccount, encodeShareCard, encryptAsset, generateVaultKey, sealForRelease, sealText, splitKey, wrapKey, type AssetPlain } from '@dm/crypto';
import { PRIVACY_NOTICE_VERSION, vaultShortId, type HeirDto, type VaultDetail, type VaultSummary } from '@dm/shared';
import { buildDeps, createApp } from '../src/app.js';
import { hashVerifier } from '../src/auth/hash.js';
import { loadConfig } from '../src/config.js';
import { asPoolLike, createPool } from '../src/db.js';
import { migrate } from '../src/migrate.js';
import { samplePdf } from './sample-pdf.js';

const OUT = fileURLToPath(new URL('../../gelistirme/', import.meta.url));
// .example alanı ayrılmıştır; bu adreslere gerçek e-posta ulaşmaz
const mail = (name: string) => `${name}@dijitalmiras.example`;
const newPassword = () => `Demo-${randomBytes(9).toString('base64url')}`;

interface Person {
  name: string;
  email: string;
  relation?: string;
  phone?: string;
}
interface OwnerSeed {
  name: string;
  email: string;
  birthDate: string;
  vault: string;
  k: number;
  assets: AssetPlain[];
  heirs: Person[];
  trustees: Person[];
}

const AYSE = { name: 'Ayşe Yılmaz', email: mail('ayse') };
const OWNERS: OwnerSeed[] = [
  {
    name: 'Mehmet Yılmaz',
    email: mail('mehmet'),
    birthDate: '1950-03-04',
    vault: 'Aile Kasası',
    k: 2,
    assets: [
      { type: 'HESAP', title: 'E-posta hesabı', fields: { 'Hizmet / adres': 'posta.example', 'Kullanıcı adı': 'mehmet', Parola: 'ornek-parola', Not: 'Hesap arşivlensin.' } },
      { type: 'NOT', title: 'Aileme not', fields: { Metin: 'Bu bir örnek nottur.' } },
    ],
    heirs: [
      { ...AYSE, relation: 'Kızı' },
      { name: 'Can Yılmaz', email: mail('can'), relation: 'Oğlu' },
    ],
    trustees: [
      { name: 'Ahmet Kara', email: mail('ahmet'), phone: '+90 555 000 00 01' },
      { name: 'Zeynep Demir', email: mail('zeynep') },
      { name: 'Deniz Aydın', email: mail('deniz'), phone: '+90 555 000 00 03' },
    ],
  },
  {
    name: 'Selin Er',
    email: mail('selin'),
    birthDate: '1962-11-20',
    vault: 'Selin Kasası',
    k: 2,
    assets: [{ type: 'NOT', title: 'Talimatlar', fields: { Metin: 'Bu da bir örnek nottur.' } }],
    heirs: [{ name: 'Burak Er', email: mail('burak'), relation: 'Oğlu' }],
    trustees: [
      { ...AYSE, phone: '+90 555 000 00 05' },
      { name: 'Zeynep Demir', email: mail('zeynep') },
    ],
  },
];
const ADMIN = mail('demo-yonetici');

async function main() {
  if (process.env.NODE_ENV === 'production') throw new Error('Örnek veri üretim ortamında oluşturulmaz.');
  const config = loadConfig();
  await migrate(config.databaseUrl);
  const db = new pg.Client({ connectionString: config.databaseUrl });
  await db.connect();
  const pool = createPool(config.databaseUrl, 4);
  const deps = buildDeps({ config, pool: asPoolLike(pool), schedulerPool: asPoolLike(pool), clock, mailer: createMemoryMailer() });
  const server = createApp(deps).listen(0, '127.0.0.1');
  try {
    await new Promise((r) => server.once('listening', r));
    const accounts = [...OWNERS.map((o) => o.email), ADMIN];
    const { rows } = await db.query('SELECT 1 FROM users WHERE email = ANY($1)', [accounts]);
    if (rows.length) throw new Error('Örnek hesaplar bu veritabanında zaten var. Yeniden oluşturmak için DATABASE_URL içinde boş bir veritabanı adı kullan.');

    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
    let cookie = '';
    const call = async <T>(method: string, path: string, body?: unknown): Promise<T> => {
      const r = await fetch(base + path, {
        method,
        headers: { 'content-type': 'application/json', cookie, 'Idempotency-Key': randomUUID() },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      const set = r.headers.get('set-cookie');
      if (set) cookie = set.split(';')[0];
      if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${await r.text()}`);
      return (await r.json()) as T;
    };

    await mkdir(`${OUT}kartlar`, { recursive: true });
    const lines = ['DİJİTAL MİRAS — DENEME HESAPLARI (yalnız yerel geliştirme)', '', 'Sahip ve yönetici girişi: /giris'];

    for (const o of OWNERS) {
      const password = newPassword();
      cookie = '';
      const { authVerifier, kek } = await deriveForAccount(o.email, password);
      await call('POST', '/auth/register', { email: o.email, authVerifier, fullName: o.name, birthDate: o.birthDate, noticeRead: true, noticeVersion: PRIVACY_NOTICE_VERSION });
      await db.query(`UPDATE users SET state = 'ETKIN' WHERE email = $1`, [o.email]); // doğrulama bağlantısı yerine
      await call('POST', '/auth/login', { email: o.email, authVerifier });

      const { publicKey } = await call<{ publicKey: string }>('GET', '/release-key');
      const key = await generateVaultKey();
      const v = await call<VaultSummary>('POST', '/vaults', { nameEnc: await sealText(o.vault, key), wrappedKey: await wrapKey(key, kek), releaseKey: await sealForRelease(key, publicKey) });
      for (const a of o.assets) await call('POST', `/vaults/${v.id}/assets`, await encryptAsset(a, key));
      for (const h of o.heirs) {
        // Ad ve yakınlık arayüzdeki biçimle şifrelenir (frontend/src/format.ts, encodeHeirLabel)
        const row = await call<HeirDto>('POST', `/vaults/${v.id}/heirs`, { email: h.email, nameEnc: await sealText(JSON.stringify({ n: h.name, r: h.relation }), key) });
        await call('PUT', `/vaults/${v.id}/heirs/${row.id}/grant`);
      }
      const shares = await splitKey(key, o.k, o.trustees.length);
      await call('POST', `/vaults/${v.id}/shares`, {
        keyVersion: v.keyVersion,
        k: o.k,
        trustees: await Promise.all(
          shares.map(async (s, i) => ({
            index: s.index,
            email: o.trustees[i].email,
            fullName: o.trustees[i].name,
            phone: o.trustees[i].phone ?? null,
            nameEnc: await sealText(o.trustees[i].name, key),
            commitment: await commitShare(s),
          })),
        ),
      });
      lines.push('', `${o.name} (sahip)`, `  e-posta: ${o.email}`, `  parola : ${password}`, `  kasa   : ${vaultShortId(v.id)}, eşik ${o.k}/${o.trustees.length}`);
      lines.push(`  mirasçı: ${o.heirs.map((h) => h.email).join(', ')}`);
      for (const [i, s] of shares.entries()) {
        const file = `kartlar/${o.email.split('@')[0]}-kasasi-${o.trustees[i].email.split('@')[0]}.txt`;
        await writeFile(OUT + file, encodeShareCard({ vaultShortId: vaultShortId(v.id), version: v.keyVersion, index: s.index, share: s.value }), 'utf8');
        await call('POST', `/vaults/${v.id}/shares/${s.index}/delivered`, { handedOver: true });
        lines.push(`  güvenilir kişi: ${o.trustees[i].email} → ${file}`);
      }
      const { state } = await call<VaultDetail>('GET', `/vaults/${v.id}`);
      if (state !== 'HAZIR') throw new Error(`${o.vault} HAZIR olmadı: ${state}`);
    }

    const adminPassword = newPassword();
    const { authVerifier } = await deriveForAccount(ADMIN, adminPassword);
    await db.query(
      `INSERT INTO users (email, role, state, verifier_hash, last_proof_at, created_at) VALUES ($1, 'YONETICI', 'ETKIN', $2, now(), now())`,
      [ADMIN, await hashVerifier(authVerifier, config.argon2)],
    );
    lines.push('', 'Yönetici', `  e-posta: ${ADMIN}`, `  parola : ${adminPassword}`);
    lines.push('', 'Mirasçı ve güvenilir kişiler parolasızdır: /portal sayfasında e-posta adresiyle kod iste, kodu /api/dev/mails içinde oku.');
    lines.push('Deneme belgesi: ornek-olum-belgesi.pdf, barkod olarak ORNEK-000001 yazılabilir.', '');

    // Kurulum bildirimleri kuyrukta kalmasın; yalnız bu örnek adreslere ait satırlar silinir
    await db.query('DELETE FROM email_outbox WHERE to_email = ANY($1)', [[...accounts, ...OWNERS.flatMap((o) => [...o.heirs, ...o.trustees].map((p) => p.email))]]);
    await writeFile(`${OUT}demo-hesaplari.txt`, lines.join('\n'), 'utf8');
    await writeFile(`${OUT}ornek-olum-belgesi.pdf`, samplePdf());
    console.log('Örnek veri hazır. Parolalar, parça kartları ve deneme PDF\'i: gelistirme/');
  } finally {
    await new Promise((r) => server.close(r));
    await Promise.all([pool.end(), db.end()]);
  }
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exitCode = 1;
});
