/**
 * enqueueEmail(): e-postayı email_outbox tablosuna yazar. Çağıranın işlemi (transaction) içinde çalışır;
 * işlem geri alınırsa e-posta da kuyruğa girmez. API ve zamanlayıcı SMTP'yi hiç tanımaz.
 */
import { normalizeEmail, type Clock, type EmailTemplate, type EmailVars, type Queryable } from '@dm/shared';

export function createEnqueueEmail(clock: Clock) {
  return async function enqueueEmail(
    db: Queryable,
    template: EmailTemplate,
    to: string,
    vars: EmailVars,
    opts: { ref?: string } = {},
  ): Promise<number> {
    const now = clock.now();
    const { rows } = await db.query<{ id: string }>(
      `INSERT INTO email_outbox (template, to_email, vars, ref, next_attempt_at, created_at)
       VALUES ($1, $2, $3, $4, $5, $5) RETURNING id`,
      [template, normalizeEmail(to), JSON.stringify(vars), opts.ref ?? null, now],
    );
    return Number(rows[0].id);
  };
}

export type EnqueueEmail = ReturnType<typeof createEnqueueEmail>;
