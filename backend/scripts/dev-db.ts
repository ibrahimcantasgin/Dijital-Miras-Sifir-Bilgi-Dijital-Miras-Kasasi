/**
 * Docker olmadan geliştirme veritabanı: embedded-postgres ile PostgreSQL 16.2'yi .pgdata klasöründe başlatır,
 * dijital_miras veritabanını oluşturur ve migration'ları uygular. Ctrl+C ile durur.
 * Bağlantı: postgres://postgres:postgres@localhost:5432/dijital_miras
 */
import EmbeddedPostgres from 'embedded-postgres';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { migrate } from '../src/migrate.js';

const port = Number(process.env.PGPORT ?? 5432);
const dataDir = fileURLToPath(new URL('../../.pgdata', import.meta.url));

async function main() {
  const pg = new EmbeddedPostgres({ databaseDir: dataDir, user: 'postgres', password: 'postgres', port, persistent: true,
    initdbFlags: ['--encoding=UTF8', '--locale=C'],
  });
  const fresh = !existsSync(dataDir);
  if (fresh) await pg.initialise();
  await pg.start();
  if (fresh) await pg.createDatabase('dijital_miras');
  const url = `postgres://postgres:postgres@localhost:${port}/dijital_miras`;
  const applied = await migrate(url);
  console.log(`PostgreSQL hazır: ${url}${applied.length ? ` (uygulandı: ${applied.join(', ')})` : ''}`);
  const stop = async () => {
    await pg.stop();
    process.exit(0);
  };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
