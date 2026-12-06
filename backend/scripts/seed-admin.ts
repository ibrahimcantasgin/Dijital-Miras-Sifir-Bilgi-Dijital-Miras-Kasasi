/**
 * Yönetici hesabı oluşturur (yönetici kaydı arayüzden yapılmaz).
 * Kullanım: backend/.env içindeki ADMIN_EMAIL ve ADMIN_PASSWORD doldurulur, ardından kök klasörde: npm run seed:admin
 * Parola ortam değişkeninden okunur, hiçbir yere yazılmaz; tarayıcıyla aynı Argon2id türetmesi kullanılır.
 */
import 'dotenv/config';
import pg from 'pg';
import { deriveForAccount } from '@dm/crypto';
import { normalizeEmail, PASSWORD_MIN_LENGTH } from '@dm/shared';
import { loadConfig } from '../src/config.js';
import { hashVerifier } from '../src/auth/hash.js';

async function main() {
  const email = normalizeEmail(process.env.ADMIN_EMAIL ?? '');
  const password = process.env.ADMIN_PASSWORD ?? '';
  if (!email.includes('@') || password.length < PASSWORD_MIN_LENGTH) {
    throw new Error(`ADMIN_EMAIL ve en az ${PASSWORD_MIN_LENGTH} karakterlik ADMIN_PASSWORD gerekir`);
  }
  const cfg = loadConfig();
  const { authVerifier } = await deriveForAccount(email, password);
  const hash = await hashVerifier(authVerifier, cfg.argon2);
  const client = new pg.Client({ connectionString: cfg.databaseUrl });
  await client.connect();
  try {
    await client.query(
      `INSERT INTO users (email, role, state, verifier_hash, last_proof_at, created_at)
       VALUES ($1, 'YONETICI', 'ETKIN', $2, now(), now())
       ON CONFLICT (email) DO UPDATE SET verifier_hash = EXCLUDED.verifier_hash, role = 'YONETICI', state = 'ETKIN'`,
      [email, hash],
    );
    console.log('Yönetici hesabı hazır.');
  } finally {
    await client.end();
  }
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
