/**
 * Kasayı TALEBE AÇIK yapan TEK dosya. İki yol vardır:
 *  - openByExpiry: 365 günlük sayaç doldu; mirasçılar ve güvenilir kişiler uyarılır, anahtar K parçayla toplanır.
 *  - openByCertificate: ölüm belgesi onaylandı; sahibin bütün kasaları açılır, mirasçı doğrudan girer ve
 *    güvenilir kişilere ileti gitmez.
 * Süreç kaydı, kasa durumu, e-postalar ve denetim kaydı çağıranın işleminde birlikte yazılır; işlem geri alınırsa
 * hiçbiri kalmaz. Çağıran sahibin kasalarını önceden kilitlemiştir (counter.ts, lockOwnerVaults).
 */
import {
  AuditEvent,
  AuditResult,
  EmailTemplate,
  ProcessTrigger,
  vaultShortId,
  type AuditPort,
  type Clock,
  type EnqueueEmailPort,
  type Queryable,
  type StateMachinePort,
  type TrusteeContact,
  type VaultState,
} from '@dm/shared';

export interface OpenVaultDeps {
  clock: Clock;
  stateMachine: StateMachinePort;
  audit: AuditPort['audit'];
  enqueueEmail: EnqueueEmailPort['enqueueEmail'];
}
type Owner = { id: string; email: string };
type VaultRef = { id: string; state: VaultState };

/** Güncel sürümde parçası olan güvenilir kişilerin iletişim bilgileri */
export async function currentTrustees(db: Queryable, vaultId: string): Promise<TrusteeContact[]> {
  const { rows } = await db.query<{ full_name: string | null; email: string; phone: string | null }>(
    `SELECT DISTINCT t.full_name, t.email, t.phone FROM shares s
     JOIN trustees t ON t.id = s.trustee_id JOIN vaults v ON v.id = s.vault_id
     WHERE s.vault_id = $1 AND s.key_version = v.key_version AND s.state <> 'GECERSIZ' ORDER BY t.email`,
    [vaultId],
  );
  return rows.map((r) => ({ fullName: r.full_name, email: r.email, phone: r.phone }));
}

export async function activeHeirs(db: Queryable, vaultId: string): Promise<{ id: string; email: string }[]> {
  const { rows } = await db.query<{ id: string; email: string }>(
    `SELECT h.id, h.email FROM heirs h JOIN grants g ON g.heir_id = h.id WHERE h.vault_id = $1 AND g.state = 'AKTIF' ORDER BY h.email`,
    [vaultId],
  );
  return rows;
}

/** 2. yol: süresi dolan sahibin HAZIR kasalarını açar */
export async function openByExpiry(deps: OpenVaultDeps, tx: Queryable, owner: Owner, vaults: VaultRef[]): Promise<number> {
  const now = deps.clock.now();
  const ready = vaults.filter((v) => v.state === 'HAZIR');
  for (const v of ready) {
    await deps.stateMachine.transition(tx, 'vault', v.id, 'TALEBE_ACIK', { via: ProcessTrigger.DOGAL_DONGU });
    await tx.query(`INSERT INTO liveness_processes (vault_id, state, trigger, opened_at) VALUES ($1, 'SURE_DOLDU', 'DOGAL_DONGU', $2)`, [v.id, now]);
    const vars = { ownerEmail: owner.email, vaultShortId: vaultShortId(v.id) };
    const trustees = await currentTrustees(tx, v.id);
    const contacts = trustees.map((t) => [t.fullName, t.email, t.phone].filter(Boolean).join(' · ')).join('\n');
    for (const h of await activeHeirs(tx, v.id)) await deps.enqueueEmail(tx, EmailTemplate.TALEBE_ACIK, h.email, { ...vars, trustees: contacts });
    for (const t of trustees) await deps.enqueueEmail(tx, EmailTemplate.PARCA_GIR_CAGRISI, t.email, vars);
    await deps.audit(tx, { event: AuditEvent.SUREC_SURE_DOLDU, actorRole: 'ZAMANLAYICI', vaultId: v.id, result: AuditResult.BASARILI });
  }
  if (ready.length) await notifyOwner(deps, tx, owner, ready, ProcessTrigger.DOGAL_DONGU);
  return ready.length;
}

/**
 * 1. yol: sahibin yetkili mirasçısı olan bütün kasalarını açar. Güvenilir kişi dağıtımı tamamlanmamış (TASLAK) kasa ve
 * süresi dolduğu için zaten açılmış kasa da dahildir. Kasa kimliği → süreç kimliği döndürür.
 */
export async function openByCertificate(deps: OpenVaultDeps, tx: Queryable, owner: Owner, vaults: VaultRef[], adminId: string | null): Promise<Map<string, string>> {
  const now = deps.clock.now();
  const processes = new Map<string, string>();
  const perHeir = new Map<string, string[]>();
  const opened: VaultRef[] = [];
  for (const v of vaults) {
    const heirs = await activeHeirs(tx, v.id);
    if (!heirs.length) continue;
    const { rows: open } = await tx.query<{ id: string }>(`SELECT id FROM liveness_processes WHERE vault_id = $1 AND state = 'SURE_DOLDU'`, [v.id]);
    if (open.length) {
      await deps.stateMachine.transition(tx, 'process', open[0].id, 'BELGEYLE_ACILDI');
      await tx.query(`UPDATE liveness_processes SET trigger = 'OLUM_BELGESI', opened_at = $2 WHERE id = $1`, [open[0].id, now]);
      processes.set(v.id, open[0].id);
    } else {
      await deps.stateMachine.transition(tx, 'vault', v.id, 'TALEBE_ACIK', { via: ProcessTrigger.OLUM_BELGESI });
      const { rows } = await tx.query<{ id: string }>(
        `INSERT INTO liveness_processes (vault_id, state, trigger, opened_at) VALUES ($1, 'BELGEYLE_ACILDI', 'OLUM_BELGESI', $2) RETURNING id`,
        [v.id, now],
      );
      processes.set(v.id, rows[0].id);
    }
    opened.push(v);
    for (const h of heirs) perHeir.set(h.email, [...(perHeir.get(h.email) ?? []), vaultShortId(v.id)]);
    await deps.audit(tx, { event: AuditEvent.KASA_ACILDI, actorRole: 'YONETICI', actorId: adminId, vaultId: v.id, result: AuditResult.BASARILI });
  }
  for (const [email, ids] of perHeir) await deps.enqueueEmail(tx, EmailTemplate.BELGEYLE_ACILDI, email, { ownerEmail: owner.email, vaults: ids.join(', ') });
  if (opened.length) await notifyOwner(deps, tx, owner, opened, ProcessTrigger.OLUM_BELGESI);
  return processes;
}

/** Sahip hayattaysa son bir şansı olsun: giriş yaparsa her şey geri kapanır */
async function notifyOwner(deps: OpenVaultDeps, tx: Queryable, owner: Owner, vaults: VaultRef[], trigger: ProcessTrigger) {
  await deps.enqueueEmail(tx, EmailTemplate.KASALAR_ACILDI_SAHIP, owner.email, { trigger, vaults: vaults.map((v) => vaultShortId(v.id)).join(', ') });
}
