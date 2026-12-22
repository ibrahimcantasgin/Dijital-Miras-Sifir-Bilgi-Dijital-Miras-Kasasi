/**
 * Kasayı TALEBE AÇIK yapan TEK işlev. Doğal yaşam döngüsü (scan.ts) ve ölüm belgesi onayı (backend) bunu kullanır.
 * Süreç kaydı, kasa durumu, iki tür e-posta ve denetim kaydı çağıranın işleminde birlikte yazılır; işlem geri
 * alınırsa hiçbiri kalmaz. Geçiş süreç başına bir kez mümkün olduğundan iletiler de bir kez gider.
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
} from '@dm/shared';
import { cancelCertificates } from './certificates.js';

export interface OpenVaultDeps {
  clock: Clock;
  stateMachine: StateMachinePort;
  audit: AuditPort['audit'];
  enqueueEmail: EnqueueEmailPort['enqueueEmail'];
}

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

export async function activeHeirEmails(db: Queryable, vaultId: string): Promise<string[]> {
  const { rows } = await db.query<{ email: string }>(
    `SELECT h.email FROM heirs h JOIN grants g ON g.heir_id = h.id WHERE h.vault_id = $1 AND g.state = 'AKTIF' ORDER BY h.email`,
    [vaultId],
  );
  return rows.map((r) => r.email);
}

export async function openVault(
  deps: OpenVaultDeps,
  tx: Queryable,
  vaultId: string,
  trigger: ProcessTrigger,
  actor: { role: string; id: string | null },
): Promise<string> {
  const now = deps.clock.now();
  const { rows: v } = await tx.query<{ owner_email: string }>(
    `SELECT u.email AS owner_email FROM vaults v JOIN users u ON u.id = v.owner_id WHERE v.id = $1 FOR UPDATE OF v`,
    [vaultId],
  );
  const { rows: running } = await tx.query<{ id: string }>(`SELECT id FROM liveness_processes WHERE vault_id = $1 AND state = 'SURUYOR'`, [vaultId]);

  // İzinsiz durumda (TASLAK, zaten TALEBE AÇIK, süreci durdurulmuş) burada 409 fırlatılır ve hiçbir şey yazılmaz
  await deps.stateMachine.transition(tx, 'vault', vaultId, 'TALEBE_ACIK', { via: trigger });

  let processId = running[0]?.id;
  if (processId) {
    await deps.stateMachine.transition(tx, 'process', processId, trigger === ProcessTrigger.OLUM_BELGESI ? 'BELGEYLE_ACILDI' : 'SURE_DOLDU');
    await tx.query(`UPDATE liveness_processes SET closed_at = $2, trigger = $3 WHERE id = $1`, [processId, now, trigger]);
  } else {
    // HAZIR kasa belgeyle açılıyor: claims.process_id zorunlu olduğundan süreç satırı doğrudan bu durumda oluşur
    const { rows } = await tx.query<{ id: string }>(
      `INSERT INTO liveness_processes (vault_id, state, trigger, started_at, ends_at, closed_at)
       VALUES ($1, 'BELGEYLE_ACILDI', 'OLUM_BELGESI', $2, $2, $2) RETURNING id`,
      [vaultId, now],
    );
    processId = rows[0].id;
  }

  // Doğal yoldan açılınca bekleyen başvurunun konusu kalmaz
  await cancelCertificates(deps, tx, { vaultId, states: ['INCELEMEDE'], now, actorRole: 'SISTEM' });

  const vars = { ownerEmail: v[0].owner_email, vaultShortId: vaultShortId(vaultId), trigger };
  const trustees = await currentTrustees(tx, vaultId);
  const contacts = trustees.map((t) => [t.fullName, t.email, t.phone].filter(Boolean).join(' · ')).join('\n');
  for (const email of await activeHeirEmails(tx, vaultId)) {
    await deps.enqueueEmail(tx, EmailTemplate.TALEBE_ACIK, email, { ...vars, trustees: contacts });
  }
  for (const t of trustees) await deps.enqueueEmail(tx, EmailTemplate.PARCA_GIR_CAGRISI, t.email, vars);

  await deps.audit(tx, {
    event: trigger === ProcessTrigger.OLUM_BELGESI ? AuditEvent.KASA_ACILDI : AuditEvent.SUREC_SURE_DOLDU,
    actorRole: actor.role,
    actorId: actor.id,
    vaultId,
    result: AuditResult.BASARILI,
  });
  return processId;
}
