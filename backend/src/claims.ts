/** Talep yardımcıları: geçerli parça sayımı ve iptal zinciri. */
import { AuditEvent, AuditResult, type Queryable, type StateMachinePort } from '@dm/shared';
import type { Audit } from './audit.js';

/**
 * FR-4.8.8: geçerli parça sayısı = talepte kabul edilmiş, geçersiz sayılmamış FARKLI indekslerin sayısı.
 * (talep, indeks) benzersiz olduğundan aynı indeks iki kez sayılamaz (Dİ-6.1.2).
 */
export async function validShareCount(db: Queryable, claimId: string): Promise<number> {
  const { rows } = await db.query<{ n: number }>(
    `SELECT count(DISTINCT ss.idx)::int AS n FROM share_submissions ss
     JOIN claims c ON c.id = ss.claim_id
     JOIN shares s ON s.vault_id = c.vault_id AND s.key_version = c.key_version AND s.idx = ss.idx
     WHERE ss.claim_id = $1 AND ss.valid AND s.state <> 'GECERSIZ'`,
    [claimId],
  );
  return rows[0].n;
}

/**
 * FR-4.5.8–4.5.9, BR-08: kasanın açık taleplerini İPTAL yapar ve şifreli parça sunumlarını siler.
 * "Süreç durduruldu" bildirimi gidecek adresleri döndürür (talep sahibi mirasçılar ve güncel parça sahipleri).
 */
export function createCancelOpenClaims(sm: StateMachinePort, audit: Audit) {
  return async function cancelOpenClaims(db: Queryable, vaultId: string): Promise<string[]> {
    const { rows } = await db.query<{ id: string; heir_email: string }>(
      `SELECT c.id, h.email AS heir_email FROM claims c JOIN heirs h ON h.id = c.heir_id
       WHERE c.vault_id = $1 AND c.state IN ('PARCA_BEKLIYOR', 'ERISIME_HAZIR') FOR UPDATE OF c`,
      [vaultId],
    );
    if (!rows.length) return [];
    const notify: string[] = [];
    for (const c of rows) {
      await sm.transition(db, 'claim', c.id, 'IPTAL');
      await db.query(`DELETE FROM share_submissions WHERE claim_id = $1`, [c.id]);
      await audit(db, { event: AuditEvent.TALEP_IPTAL, actorRole: 'SAHIP', vaultId, result: AuditResult.BASARILI });
      notify.push(c.heir_email);
    }
    const { rows: trustees } = await db.query<{ email: string }>(
      `SELECT DISTINCT t.email FROM shares s JOIN trustees t ON t.id = s.trustee_id JOIN vaults v ON v.id = s.vault_id
       WHERE s.vault_id = $1 AND s.key_version = v.key_version AND s.state <> 'GECERSIZ'`,
      [vaultId],
    );
    notify.push(...trustees.map((t) => t.email));
    return notify;
  };
}
