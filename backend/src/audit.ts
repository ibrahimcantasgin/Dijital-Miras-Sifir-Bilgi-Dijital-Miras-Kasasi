/**
 * audit(): tek denetim kaydı fonksiyonu (FR-4.10.2, FR-4.10.4). Herkes çağırır.
 * Yalnız olay türü, aktör rolü ve numarası, kasa numarası, sonuç ve ret kodu yazılır.
 * İçerik, parça değeri, parola, doğrulayıcı, OTP veya e-posta adresi ALMAZ.
 */
import type { AuditEntry, Clock, Queryable } from '@dm/shared';

export function createAudit(clock: Clock) {
  return async function audit(db: Queryable, e: AuditEntry): Promise<void> {
    await db.query(
      `INSERT INTO audit_log (at, event, actor_role, actor_id, vault_id, result, reason)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [clock.now(), e.event, e.actorRole, e.actorId ?? null, e.vaultId ?? null, e.result, e.reason ?? null],
    );
  };
}

export type Audit = ReturnType<typeof createAudit>;
