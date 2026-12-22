/** Ölüm belgesi başvurusunun iptali ve belge içeriğinin saklama süresi sonunda silinmesi. */
import { AuditEvent, AuditResult, CERT_RETENTION_DAYS, type AuditPort, type CertificateState, type Queryable, type StateMachinePort } from '@dm/shared';
import { addDays } from '../clock.js';

/**
 * Kasanın verilen durumlardaki başvurularını İPTAL yapar; belge 30 gün sonra silinir.
 * Çağıran önce kasa satırını kilitlemiş olmalıdır (kilit sırası: kasa → süreç → başvuru → talep).
 */
export async function cancelCertificates(
  deps: { stateMachine: StateMachinePort; audit: AuditPort['audit'] },
  db: Queryable,
  o: { vaultId: string; states: CertificateState[]; now: Date; actorRole: string; actorId?: string | null },
): Promise<number> {
  const { rows } = await db.query<{ id: string }>(
    `SELECT id FROM death_certificates WHERE vault_id = $1 AND state = ANY($2::text[])`,
    [o.vaultId, o.states],
  );
  for (const r of rows) {
    await deps.stateMachine.transition(db, 'certificate', r.id, 'IPTAL');
    // Karar verilmiş başvuruda silme zamanı karardan sayılır, ertelenmez
    await db.query(`UPDATE death_certificates SET purge_at = COALESCE(purge_at, $2) WHERE id = $1`, [r.id, addDays(o.now, CERT_RETENTION_DAYS)]);
    await deps.audit(db, {
      event: AuditEvent.BELGE_IPTAL,
      actorRole: o.actorRole,
      actorId: o.actorId ?? null,
      vaultId: o.vaultId,
      result: AuditResult.BASARILI,
    });
  }
  return rows.length;
}

/** Süresi dolan belgelerin içeriğini siler; özet ve karar kalır. Belge içeriği okunmaz. */
export async function purgeCertificates(deps: { audit: AuditPort['audit'] }, db: Queryable, now: Date): Promise<number> {
  const { rows } = await db.query<{ vault_id: string }>(
    `UPDATE death_certificates SET doc_enc = NULL, purge_at = NULL WHERE purge_at <= $1 RETURNING vault_id`,
    [now],
  );
  for (const r of rows) {
    await deps.audit(db, { event: AuditEvent.BELGE_SILINDI, actorRole: 'ZAMANLAYICI', vaultId: r.vault_id, result: AuditResult.BASARILI });
  }
  return rows.length;
}
