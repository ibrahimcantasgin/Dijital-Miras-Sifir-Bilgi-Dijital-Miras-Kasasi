/**
 * Migration çalıştırıcı: veri_tabanı_mimarisi/migrations/*.sql dosyalarını sırayla, her birini tek işlemde uygular.
 * Uygulananlar schema_migrations tablosunda tutulur.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import 'dotenv/config';
import pg from 'pg';

export const MIGRATIONS_DIR = fileURLToPath(new URL('../../veri_tabanı_mimarisi/migrations/', import.meta.url));

/**
 * Bağlantı adresindeki veritabanı yoksa (ör. bilgisayardaki PostgreSQL'de ilk çalıştırma) oluşturur.
 * Oluşturma için aynı kullanıcıyla "postgres" veritabanına bağlanılır.
 */
export async function ensureDatabase(connectionString: string): Promise<boolean> {
  const probe = new pg.Client({ connectionString });
  try {
    await probe.connect();
    return false;
  } catch (err) {
    if ((err as { code?: string }).code !== '3D000') throw err; // 3D000: veritabanı yok
  } finally {
    await probe.end().catch(() => undefined);
  }
  const url = new URL(connectionString);
  const name = decodeURIComponent(url.pathname.slice(1));
  if (!/^[A-Za-z0-9_]+$/.test(name)) throw new Error(`Geçersiz veritabanı adı: ${name}`);
  url.pathname = '/postgres';
  const admin = new pg.Client({ connectionString: url.toString() });
  await admin.connect();
  try {
    await admin.query(`CREATE DATABASE "${name}" ENCODING 'UTF8' TEMPLATE template0`);
  } finally {
    await admin.end();
  }
  return true;
}

export async function migrate(connectionString: string, dir = MIGRATIONS_DIR): Promise<string[]> {
  if (await ensureDatabase(connectionString)) console.log(`Veritabanı oluşturuldu: ${new URL(connectionString).pathname.slice(1)}`);
  const client = new pg.Client({ connectionString });
  await client.connect();
  const applied: string[] = [];
  try {
    await client.query(`CREATE TABLE IF NOT EXISTS schema_migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())`);
    const done = new Set((await client.query<{ name: string }>('SELECT name FROM schema_migrations')).rows.map((r) => r.name));
    const files = readdirSync(dir).filter((f) => f.endsWith('.sql')).sort();
    for (const f of files) {
      if (done.has(f)) continue;
      const sql = readFileSync(path.join(dir, f), 'utf8');
      await client.query('BEGIN');
      try {
        await client.query(sql);
        await client.query('INSERT INTO schema_migrations (name) VALUES ($1)', [f]);
        await client.query('COMMIT');
        applied.push(f);
      } catch (err) {
        await client.query('ROLLBACK');
        throw err;
      }
    }
  } finally {
    await client.end();
  }
  return applied;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const url = process.env.DATABASE_URL ?? 'postgres://postgres:postgres@localhost:5432/dijital_miras'; // .env'den okunur
  migrate(url)
    .then((a) => console.log(a.length ? `Uygulandı: ${a.join(', ')}` : 'Veritabanı güncel'))
    .catch((e) => {
      console.error('Migration başarısız:', e instanceof Error ? e.message : e);
      process.exit(1);
    });
}
