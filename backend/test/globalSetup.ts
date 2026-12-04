/**
 * Test veritabanı: Docker olmadan embedded-postgres ile gerçek PostgreSQL 16.2.
 * Migration'lar bir kez "dm_template" veritabanına uygulanır; her test dosyası bu şablondan kendi veritabanını açar.
 */
import EmbeddedPostgres from 'embedded-postgres';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import pg from 'pg';
import type { GlobalSetupContext } from 'vitest/node';
import { migrate } from '../src/migrate.js';

declare module 'vitest' {
  export interface ProvidedContext {
    pgBaseUrl: string;
  }
}

export default async function setup({ provide }: GlobalSetupContext) {
  const port = 54329 + Math.floor(Math.random() * 400);
  const dir = mkdtempSync(path.join(tmpdir(), 'dm-pg-'));
  const db = new EmbeddedPostgres({ databaseDir: dir, user: 'postgres', password: 'postgres', port, persistent: false, onLog: () => undefined,
    // Windows'ta Türkçe yerel ayarla initdb çöküyor; küme UTF-8 + C yerel ayarıyla kurulur (sıralama uygulamada compareTr ile yapılır)
    initdbFlags: ['--encoding=UTF8', '--locale=C'],
  });
  await db.initialise();
  await db.start();
  await db.createDatabase('dm_template');
  const base = `postgres://postgres:postgres@localhost:${port}`;
  await migrate(`${base}/dm_template`);
  // Zamanlayıcı yetkilerini sınamak için dm_scheduler rolüne üye giriş kullanıcısı
  const c = new pg.Client({ connectionString: `${base}/dm_template` });
  await c.connect();
  await c.query(`CREATE ROLE sched_login LOGIN PASSWORD 'sched' IN ROLE dm_scheduler`);
  await c.query(`CREATE ROLE app_login LOGIN PASSWORD 'app' IN ROLE dm_app`);
  await c.end();
  provide('pgBaseUrl', base);
  return async () => {
    await db.stop();
    rmSync(dir, { recursive: true, force: true });
  };
}
