/**
 * Kaba kuvvet sınırı (FR-4.1.5, NFR-5.2.2): 15 dakika içinde 5 başarısız denemeden sonra o adres için
 * 15 dakika boyunca doğru parola/kod da reddedilir. Kilit süresince yapılan denemeler kilidi uzatmaz.
 */
import { ATTEMPT_MAX, ATTEMPT_WINDOW_MINUTES, type Queryable } from '@dm/shared';

export type AttemptKind = 'PAROLA' | 'OTP' | 'OTP_ISTEK';
const WINDOW_MS = ATTEMPT_WINDOW_MINUTES * 60 * 1000;

/** Yalnız geliştirme: .env içinde DM_DISABLE_RATE_LIMIT=1 iken kilit ve istek sınırı uygulanmaz (üretimde yok sayılır). */
function rateLimitDisabled(): boolean {
  return process.env.DM_DISABLE_RATE_LIMIT === '1' && process.env.NODE_ENV !== 'production';
}

export async function lockedUntil(db: Queryable, kind: AttemptKind, subject: string, now: Date): Promise<Date | null> {
  if (rateLimitDisabled()) return null;
  const { rows } = await db.query<{ at: Date }>(
    `SELECT at FROM login_attempts WHERE kind = $1 AND subject = $2 AND success = false AND at > $3 AND at <= $4 ORDER BY at`,
    [kind, subject, new Date(now.getTime() - 2 * WINDOW_MS), now],
  );
  const t = rows.map((r) => new Date(r.at).getTime());
  let until: number | null = null;
  for (let i = ATTEMPT_MAX - 1; i < t.length; i++) {
    if (t[i] - t[i - (ATTEMPT_MAX - 1)] <= WINDOW_MS && now.getTime() < t[i] + WINDOW_MS) {
      until = Math.max(until ?? 0, t[i] + WINDOW_MS);
    }
  }
  return until ? new Date(until) : null;
}

export async function recordAttempt(db: Queryable, kind: AttemptKind, subject: string, success: boolean, now: Date): Promise<void> {
  await db.query(`INSERT INTO login_attempts (kind, subject, success, at) VALUES ($1, $2, $3, $4)`, [kind, subject, success, now]);
}

/** OTP isteği sınırı: adres başına 15 dakikada en fazla 5 kod */
export async function tooManyRequests(db: Queryable, kind: AttemptKind, subject: string, now: Date): Promise<boolean> {
  if (rateLimitDisabled()) return false;
  const { rows } = await db.query<{ n: number }>(
    `SELECT count(*)::int AS n FROM login_attempts WHERE kind = $1 AND subject = $2 AND at > $3`,
    [kind, subject, new Date(now.getTime() - WINDOW_MS)],
  );
  return rows[0].n >= ATTEMPT_MAX;
}
