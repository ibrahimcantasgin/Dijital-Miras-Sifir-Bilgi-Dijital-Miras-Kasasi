/**
 * Testler gerçek PostgreSQL ister. TEST_DATABASE_URL, veritabanı ve rol oluşturabilen bir kullanıcıyı göstermelidir.
 * Her test dosyası kendi geçici veritabanını kurar ve siler; mevcut veritabanlarına dokunulmaz.
 */
import pg from 'pg';

export const TEST_URL = process.env.TEST_DATABASE_URL ?? 'postgres://postgres:postgres@localhost:5432/postgres';

export default async function setup() {
  const c = new pg.Client({ connectionString: TEST_URL });
  await c.connect();
  // Roller küme genelidir; paralel dosyalar yarışmasın diye burada bir kez oluşturulur
  for (const [role, login] of [
    ['dm_app', 'dm_test_app'],
    ['dm_scheduler', 'dm_test_scheduler'],
  ]) {
    await c.query(`DO $$ BEGIN
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = '${role}') THEN CREATE ROLE ${role} NOLOGIN; END IF;
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = '${login}') THEN CREATE ROLE ${login} LOGIN PASSWORD 'dm_test' IN ROLE ${role}; END IF;
    END $$`);
  }
  await c.end();
  return async () => {
    const d = new pg.Client({ connectionString: TEST_URL });
    await d.connect();
    await d.query('DROP ROLE IF EXISTS dm_test_app');
    await d.query('DROP ROLE IF EXISTS dm_test_scheduler');
    await d.end();
  };
}
