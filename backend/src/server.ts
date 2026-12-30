/** API süreci: migration, bağlantı havuzları, zamanlanmış işler ve HTTP sunucusu. Ayarlar backend/.env dosyasından okunur. */
import 'dotenv/config';
import { clock, createMemoryMailer, createSmtpMailer, smtpConfigFromEnv, startJobs } from '@dm/background';
import { loadConfig } from './config.js';
import { asPoolLike, createPool } from './db.js';
import { migrate } from './migrate.js';
import { buildDeps, createApp } from './app.js';
import { log } from './errors.js';

async function main() {
  const config = loadConfig();
  if (process.env.DM_AUTO_MIGRATE !== '0') {
    const applied = await migrate(config.databaseUrl);
    if (applied.length) log('bilgi', 'migration uygulandı', { dosyalar: applied.join(',') });
  }
  const pool = createPool(config.databaseUrl);
  const schedulerPool = config.schedulerDatabaseUrl !== config.databaseUrl ? createPool(config.schedulerDatabaseUrl, 4) : pool;
  // SMTP sunucusu olmadan gösterim: iletiler bellekte tutulur ve /api/dev/mails ile okunur (yalnız geliştirme)
  const devMailbox = config.devTools && process.env.DM_DEV_MAILBOX === '1' ? createMemoryMailer() : undefined;
  const deps = buildDeps({
    config,
    pool: asPoolLike(pool),
    schedulerPool: asPoolLike(schedulerPool),
    clock,
    mailer: devMailbox ?? createSmtpMailer(smtpConfigFromEnv()),
  });
  // Açılış anahtarı ilk çalıştırmada üretilir; DOC_ENC_KEY değişmişse sunucu burada açık bir iletiyle durur
  await deps.releaseKeys.publicKey();
  const app = createApp(deps, { devMailbox });
  const jobs = config.startJobs
    ? startJobs(deps.scheduler, deps.outbox, { scanCron: config.scanCron, outboxCron: config.outboxCron }, (job, e) =>
        log('hata', 'zamanlanmış iş başarısız', { is: job, ad: e instanceof Error ? e.name : 'Hata' }),
      )
    : null;
  const server = app.listen(config.port, () => log('bilgi', 'API dinliyor', { port: config.port, gelistirmeAraclari: String(config.devTools) }));
  const stop = () => {
    jobs?.stop();
    server.close(() => {
      void Promise.all([pool.end(), schedulerPool === pool ? null : schedulerPool.end()]).then(() => process.exit(0));
    });
  };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
}

main().catch((e) => {
  console.error('Başlatma başarısız:', e instanceof Error ? e.message : e);
  process.exit(1);
});
