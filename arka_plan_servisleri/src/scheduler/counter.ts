/**
 * 365 günlük yaşam sayacı: ölüm belgesi sunulunca durur, ret veya iptalde kaldığı yerden sürer, sahip sisteme
 * her girdiğinde baştan başlar.
 *
 * Kilit sırası her yerde aynıdır: sahibin kasaları (id sırasıyla) → sahip → süreç → başvuru → talep.
 */
import {
  AuditEvent,
  AuditResult,
  EmailTemplate,
  OPEN_PROCESS_STATES,
  vaultShortId,
  type AuditPort,
  type EnqueueEmailPort,
  type Queryable,
  type StateMachinePort,
  type VaultState,
} from '@dm/shared';
import { cancelCertificates } from './certificates.js';
import { activeHeirs, currentTrustees } from './openVault.js';

/** Gönderilmeyi bekleyen uyarı e-postalarının kuyruk etiketi */
export const reminderRef = (ownerId: string) => `sayac-${ownerId}`;

/** Sahibin bütün kasalarını sabit sırayla kilitler; sayaç, başvuru ve açılış kararları bu kilitle sıraya girer */
export async function lockOwnerVaults(db: Queryable, ownerId: string): Promise<{ id: string; state: VaultState }[]> {
  const { rows } = await db.query<{ id: string; state: VaultState }>(`SELECT id, state FROM vaults WHERE owner_id = $1 ORDER BY id FOR UPDATE`, [ownerId]);
  return rows;
}

export async function pauseCounter(deps: { audit: AuditPort['audit'] }, db: Queryable, ownerId: string, now: Date): Promise<void> {
  const r = await db.query(`UPDATE users SET counter_paused_at = $2 WHERE id = $1 AND counter_paused_at IS NULL`, [ownerId, now]);
  if (r.rowCount) await deps.audit(db, { event: AuditEvent.SAYAC_DURDU, actorRole: 'SISTEM', result: AuditResult.BASARILI });
}

/** Durma süresi sayaca eklenir; kalan gün, durduğu andakiyle aynı kalır */
export async function resumeCounter(deps: { audit: AuditPort['audit'] }, db: Queryable, ownerId: string, now: Date): Promise<void> {
  const r = await db.query(
    `UPDATE users SET last_proof_at = last_proof_at + ($2::timestamptz - counter_paused_at), counter_paused_at = NULL
     WHERE id = $1 AND counter_paused_at IS NOT NULL`,
    [ownerId, now],
  );
  if (r.rowCount) await deps.audit(db, { event: AuditEvent.SAYAC_DEVAM, actorRole: 'SISTEM', result: AuditResult.BASARILI });
}

export interface ProofDeps {
  stateMachine: StateMachinePort;
  audit: AuditPort['audit'];
  enqueueEmail: EnqueueEmailPort['enqueueEmail'];
  /** Kasanın açık taleplerini İPTAL yapar, sunumlarını siler; bilgilendirilecek adresleri döndürür (FR-4.5.8–4.5.9). */
  cancelOpenClaims(db: Queryable, vaultId: string): Promise<string[]>;
  /** Açılmış kasayı yeniden kapatır: koşullar tamsa HAZIR, değilse TASLAK */
  closeVault(db: Queryable, vaultId: string): Promise<void>;
}

/**
 * Yaşam kanıtı: sahip ana parolasıyla doğrulandı (giriş, kilit açma veya "Hayattayım"). Sayaç 365 günden baştan başlar;
 * varsa ölüm belgesi başvurusu, açılış ve talepler iptal edilir. Çağıranın işlemi içinde çalışır.
 */
export async function recordProofOfLife(deps: ProofDeps, c: Queryable, owner: { userId: string; email: string }, now: Date): Promise<void> {
  // Kuyrukta bekleyen uyarı artık gereksiz
  await c.query(`UPDATE email_outbox SET status = 'BASARISIZ', vars = '{}'::jsonb WHERE status = 'BEKLIYOR' AND ref = $1`, [reminderRef(owner.userId)]);
  const vaults = await lockOwnerVaults(c, owner.userId);
  await c.query(`UPDATE users SET last_proof_at = $2, counter_paused_at = NULL, proof_cycle = proof_cycle + 1 WHERE id = $1`, [owner.userId, now]);

  // Aynı kişi birden çok kasada kayıtlı olabilir; herkese tek ileti gider
  const notify = new Map<string, Set<string>>();
  const tell = (email: string, vaultId: string) => notify.set(email, (notify.get(email) ?? new Set()).add(vaultShortId(vaultId)));

  const { rows: applicants } = await c.query<{ email: string; vault_id: string }>(
    `SELECT h.email, d.vault_id FROM death_certificates d JOIN heirs h ON h.id = d.heir_id
     WHERE d.owner_id = $1 AND d.state IN ('INCELEMEDE', 'ONAYLANDI')`,
    [owner.userId],
  );
  for (const a of applicants) tell(a.email, a.vault_id);
  await cancelCertificates(deps, c, { ownerId: owner.userId, states: ['INCELEMEDE', 'ONAYLANDI'], now, actorRole: 'SAHIP', actorId: owner.userId });

  for (const v of vaults) {
    if (v.state !== 'TALEBE_ACIK') continue;
    for (const h of await activeHeirs(c, v.id)) tell(h.email, v.id);
    const { rows: procs } = await c.query<{ id: string; state: string }>(
      `SELECT id, state FROM liveness_processes WHERE vault_id = $1 AND state = ANY($2::text[])`,
      [v.id, OPEN_PROCESS_STATES],
    );
    // FR-4.5.8–4.5.9: açık talepler İPTAL, sunumlar silinir
    const claimants = await deps.cancelOpenClaims(c, v.id);
    for (const e of claimants) tell(e, v.id);
    // Belgeyle açılan kasada güvenilir kişiler yalnız bir talep oluştuysa çağrılmıştır
    if (claimants.length || procs.some((p) => p.state === 'SURE_DOLDU')) for (const t of await currentTrustees(c, v.id)) tell(t.email, v.id);
    for (const p of procs) {
      await deps.stateMachine.transition(c, 'process', p.id, 'SAHIP_IPTAL');
      await c.query(`UPDATE liveness_processes SET closed_at = $2 WHERE id = $1`, [p.id, now]);
    }
    await deps.closeVault(c, v.id);
    await deps.audit(c, { event: AuditEvent.SUREC_IPTAL, actorRole: 'SAHIP', actorId: owner.userId, vaultId: v.id, result: AuditResult.BASARILI });
  }
  for (const [email, ids] of notify) {
    await deps.enqueueEmail(c, EmailTemplate.SUREC_DURDURULDU, email, { ownerEmail: owner.email, vaults: [...ids].join(', ') });
  }
  await deps.audit(c, { event: AuditEvent.YASAM_KANITI, actorRole: 'SAHIP', actorId: owner.userId, result: AuditResult.BASARILI });
}
