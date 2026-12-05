/**
 * Outbox işçisi: kuyruktaki e-postaları SMTP'ye iletir.
 *  - 2xx: GONDERILDI; SMTP kabul zamanı (accepted_at) kaydedilir (FR-4.5.2 bu zamanı kullanır).
 *  - 4xx veya bağlantı hatası: 5, 15, 60 dk sonra yeniden denenir (NFR-5.3.3); sonra BASARISIZ.
 *  - 5xx: hemen BASARISIZ.
 * Gönderimden sonra kod/belirteç gibi değişkenler satırdan silinir. Hata kayıtlarında alıcı adresi tutulmaz.
 */
import { AuditEvent, AuditResult, SMTP_RETRY_MINUTES, type AuditPort, type Clock, type EmailTemplate } from '@dm/shared';
import { withTx, type PoolLike, type TxClient } from '../db.js';
import { addMinutes } from '../clock.js';
import { renderEmail, SENSITIVE_VARS } from './templates/index.js';
import { SmtpError, type Mailer } from './mailer.js';

export interface OutboxHooks {
  /** İleti SMTP'ce kabul edildiğinde, aynı işlem içinde çağrılır */
  onAccepted?(client: TxClient, ref: string, acceptedAt: Date): Promise<void>;
}

export interface OutboxWorkerDeps {
  pool: PoolLike;
  clock: Clock;
  mailer: Mailer;
  audit: AuditPort['audit'];
  from: string;
  appUrl: string;
  hooks?: OutboxHooks;
}

interface OutboxRow {
  id: string;
  template: EmailTemplate;
  to_email: string;
  vars: Record<string, string | number | null>;
  ref: string | null;
  attempts: number;
}

function vaultIdFromRef(ref: string | null): string | null {
  const m = ref && /:([0-9a-f-]{36})/.exec(ref);
  return m ? m[1] : null;
}

function redact(vars: OutboxRow['vars']): OutboxRow['vars'] {
  const out = { ...vars };
  for (const k of SENSITIVE_VARS) if (k in out) out[k] = null;
  return out;
}

/** Vadesi gelmiş en fazla `limit` iletiyi işler; işlenen ileti sayısını döndürür. */
export async function processOutbox(deps: OutboxWorkerDeps, limit = 50): Promise<number> {
  let processed = 0;
  for (; processed < limit; processed++) {
    const done = await withTx(deps.pool, async (c) => {
      const now = deps.clock.now();
      const { rows } = await c.query<OutboxRow>(
        `SELECT id, template, to_email, vars, ref, attempts FROM email_outbox
         WHERE status = 'BEKLIYOR' AND next_attempt_at <= $1
         ORDER BY next_attempt_at, id LIMIT 1 FOR UPDATE SKIP LOCKED`,
        [now],
      );
      if (!rows.length) return false;
      const row = rows[0];
      const msg = renderEmail(row.template, row.vars, { appUrl: deps.appUrl });
      try {
        const res = await deps.mailer.send({ from: deps.from, to: row.to_email, ...msg });
        const acceptedAt = deps.clock.now();
        await c.query(
          `UPDATE email_outbox SET status = 'GONDERILDI', accepted_at = $2, last_code = $3,
             attempts = attempts + 1, vars = $4 WHERE id = $1`,
          [row.id, acceptedAt, res.code, JSON.stringify(redact(row.vars))],
        );
        if (row.ref && deps.hooks?.onAccepted) await deps.hooks.onAccepted(c, row.ref, acceptedAt);
      } catch (err) {
        const smtp = err instanceof SmtpError ? err : new SmtpError(null, 'SMTP gönderimi başarısız');
        const attempt = row.attempts + 1;
        const retry = smtp.transient && attempt <= SMTP_RETRY_MINUTES.length;
        if (retry) {
          await c.query(
            `UPDATE email_outbox SET attempts = $2, last_code = $3, next_attempt_at = $4 WHERE id = $1`,
            [row.id, attempt, smtp.responseCode, addMinutes(now, SMTP_RETRY_MINUTES[attempt - 1])],
          );
        } else {
          await c.query(
            `UPDATE email_outbox SET status = 'BASARISIZ', attempts = $2, last_code = $3, vars = $4 WHERE id = $1`,
            [row.id, attempt, smtp.responseCode, JSON.stringify(redact(row.vars))],
          );
        }
        await deps.audit(c, {
          event: AuditEvent.EPOSTA_HATASI,
          actorRole: 'SISTEM',
          actorId: null,
          vaultId: vaultIdFromRef(row.ref),
          result: retry ? AuditResult.BASARISIZ : AuditResult.REDDEDILDI,
        });
      }
      return true;
    });
    if (!done) break;
  }
  return processed;
}
