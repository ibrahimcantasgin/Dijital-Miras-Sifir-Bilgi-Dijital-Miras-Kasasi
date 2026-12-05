/**
 * node-cron zamanlaması. Zamanlayıcı API sürecinde çalışır (Tablo 2.3).
 *  - Günlük tarama: varsayılan her gün 03:00 (Europe/Istanbul). NFR-5.1.4: ilk hatırlatma son tarihten ≤ 24 saat sonra.
 *  - Outbox işçisi: varsayılan 15 saniyede bir.
 * Aynı iş üst üste binerse ikinci çalıştırma atlanır.
 */
import cron from 'node-cron';
import { runDailyScan, type SchedulerDeps } from './scan.js';
import { processOutbox, type OutboxWorkerDeps } from '../notify/worker.js';

export interface JobsConfig {
  scanCron: string;
  outboxCron: string;
}

export const DEFAULT_JOBS: JobsConfig = { scanCron: '0 3 * * *', outboxCron: '*/15 * * * * *' };

export interface RunningJobs {
  stop(): void;
  runNow(): Promise<void>;
}

function guarded(fn: () => Promise<unknown>, onError: (e: unknown) => void) {
  let running = false;
  return async () => {
    if (running) return;
    running = true;
    try {
      await fn();
    } catch (e) {
      onError(e);
    } finally {
      running = false;
    }
  };
}

export function startJobs(
  scheduler: SchedulerDeps,
  outbox: OutboxWorkerDeps,
  cfg: JobsConfig = DEFAULT_JOBS,
  onError: (job: string, e: unknown) => void = () => undefined,
): RunningJobs {
  const scan = guarded(() => runDailyScan(scheduler), (e) => onError('tarama', e));
  const send = guarded(() => processOutbox(outbox), (e) => onError('outbox', e));
  const t1 = cron.schedule(cfg.scanCron, scan, { timezone: 'Europe/Istanbul' });
  const t2 = cron.schedule(cfg.outboxCron, send, { timezone: 'Europe/Istanbul' });
  return {
    stop() {
      t1.stop();
      t2.stop();
    },
    async runNow() {
      await runDailyScan(scheduler);
      await processOutbox(outbox);
    },
  };
}
