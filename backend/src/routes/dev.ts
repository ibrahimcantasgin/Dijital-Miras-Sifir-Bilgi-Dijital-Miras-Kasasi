/**
 * Geliştirme/pilot gösterimi araçları: saati ileri sarma, zamanlanmış işleri hemen çalıştırma ve (SMTP yoksa)
 * bellek içi posta kutusu. Yalnız DM_DEV_TOOLS=1 ve NODE_ENV≠production iken bağlanır; aksi halde bu yollar 404 döner.
 */
import { Router } from 'express';
import { processOutbox, runDailyScan, type MemoryMailer } from '@dm/background';
import { ErrorCode } from '@dm/shared';
import type { AppDeps } from '../context.js';
import { ApiError, wrap } from '../errors.js';

export function devRouter(deps: AppDeps, mailbox?: MemoryMailer): Router {
  const r = Router();
  r.post(
    '/dev/clock',
    wrap(async (req, res) => {
      const now = deps.clock.advance(Number(req.body.advanceMinutes) * 60 * 1000);
      res.json({ now: now.toISOString() });
    }),
  );
  r.post(
    '/dev/run-jobs',
    wrap(async (_req, res) => {
      await processOutbox(deps.outbox);
      await runDailyScan(deps.scheduler);
      await processOutbox(deps.outbox);
      res.json({ ok: true });
    }),
  );
  r.get(
    '/dev/mails',
    wrap(async (_req, res) => {
      if (!mailbox) throw new ApiError(404, ErrorCode.BULUNAMADI);
      res.json(
        mailbox.sent
          .slice(-50)
          .reverse()
          .map((m) => ({ to: m.to, subject: m.subject, text: m.text, at: new Date(m.at).toISOString() })),
      );
    }),
  );
  return r;
}
