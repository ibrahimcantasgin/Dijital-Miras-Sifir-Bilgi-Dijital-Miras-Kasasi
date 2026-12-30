/** Ölüm belgesi başvurusunun iptali ve belge içeriğinin saklama süresi sonunda silinmesi. */
import { AuditEvent, AuditResult, CERT_RETENTION_DAYS, type AuditPort, type CertificateState, type Queryable, type StateMachinePort } from '@dm/shared';
import { addDays } from '../clock.js';

/**
 * Sahip hakkındaki, verilen durumlardaki başvuruları İPTAL yapar; belge 30 gün sonra silinir. heirId verilirse yalnız
 * o mirasçının başvurusu iptal edilir. Çağıran önce ilgili kasa satırlarını kilitlemiş olmalıdır.
 */
export async function cancelCertificates(
  deps: { stateMachine: StateMachinePort; audit: AuditPort['audit'] },
  db: Queryable,
  o: { ownerId: string; heirId?: string; states: CertificateState[]; now: Date; actorRole: string; actorId?: string | null },
): Promise<number> {
  const { rows } = await db.query<{ id: string; vault_id: string }>(
    `SELECT id, vault_id FROM death_certificates WHERE owner_id = $1 AND state = ANY($2::text[]) AND ($3::uuid IS NULL OR heir_id = $3)`,
    [o.ownerId, o.states, o.heirId ?? null],
  );
  for (const r of rows) {
    await deps.stateMachine.transition(db, 'certificate', r.id, 'IPTAL');
    // Karar verilmiş başvuruda silme zamanı karardan sayılır, ertelenmez
    await db.query(`UPDATE death_certificates SET purge_at = COALESCE(purge_at, $2) WHERE id = $1 AND doc_enc IS NOT NULL`, [
      r.id,
      addDays(o.now, CERT_RETENTION_DAYS),
    ]);
    await deps.audit(db, {
      event: AuditEvent.BELGE_IPTAL,
      actorRole: o.actorRole,
      actorId: o.actorId ?? null,
      vaultId: r.vault_id,
      result: AuditResult.BASARILI,
    });
  }
  return rows.length;
}

/** Süresi dolan belgelerin içeriğini ve başvuranın adını, telefonunu siler; özet ve karar kalır. Belge içeriği okunmaz. */
export async function purgeCertificates(deps: { audit: AuditPort['audit'] }, db: Queryable, now: Date): Promise<number> {
  const { rows } = await db.query<{ vault_id: string }>(
    `UPDATE death_certificates SET doc_enc = NULL, purge_at = NULL, applicant_name = NULL, applicant_phone = NULL
     WHERE purge_at <= $1 RETURNING vault_id`,
    [now],
  );
  for (const r of rows) {
    await deps.audit(db, { event: AuditEvent.BELGE_SILINDI, actorRole: 'ZAMANLAYICI', vaultId: r.vault_id, result: AuditResult.BASARILI });
  }
  return rows.length;
}
