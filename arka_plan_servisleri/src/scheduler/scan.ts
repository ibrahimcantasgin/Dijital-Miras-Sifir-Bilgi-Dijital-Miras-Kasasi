/**
 * Yaşam kanıtı taraması (UC-07, FR-4.5.1–4.5.5, FR-4.5.10, BR-05, BR-06).
 *
 * Zamanlayıcı aktör değil tetikleyicidir: yalnız durum değiştirir ve bildirim ister; anahtar, parça veya
 * içerik iletmez ve tek başına erişim açamaz (BR-06). Şifreli varlık ve parça sunumu tablolarına
 * dokunmaz (FR-4.5.11; veritabanında dm_scheduler rolüyle de zorunlu). Durum geçişleri yalnız
 * stateMachine.transition üzerinden yapılır; doğrudan "UPDATE vaults" yasaktır.
 *
 * Tekrar çalıştırmaya dayanıklılık (FR-4.5.5, Dİ-6.1.3): aynı gün kaç kez çalışırsa çalışsın her kademe
 * bir kez gönderilir; (süreç, kademe) benzersiz indeksi ve bekleyen 0. kademe iletisinin denetimi bunu sağlar.
 */
import {
  AuditEvent,
  AuditResult,
  EmailTemplate,
  PROCESS_DAYS,
  ProcessTrigger,
  STAGE_DAYS,
  vaultShortId,
  type AuditPort,
  type Clock,
  type EnqueueEmailPort,
  type StateMachinePort,
} from '@dm/shared';
import { withTx, type PoolLike, type TxClient } from '../db.js';
import { addDays, DAY_MS } from '../clock.js';
import { purgeCertificates } from './certificates.js';
import { openVault } from './openVault.js';

export interface SchedulerDeps {
  pool: PoolLike;
  clock: Clock;
  stateMachine: StateMachinePort;
  audit: AuditPort['audit'];
  enqueueEmail: EnqueueEmailPort['enqueueEmail'];
}

export interface ScanReport {
  firstReminders: number;
  stageReminders: number;
  expired: number;
  skipped: number;
  purgedDocuments: number;
}

export const STAGE0_REF = 'liveness0:';

const SYSTEM = { actorRole: 'ZAMANLAYICI', actorId: null };

export async function runDailyScan(deps: SchedulerDeps): Promise<ScanReport> {
  const report: ScanReport = { firstReminders: 0, stageReminders: 0, expired: 0, skipped: 0, purgedDocuments: 0 };
  const now = deps.clock.now();
  let failure: unknown;

  // 1) 30 gün onaysız dolan süreçler → SÜRE DOLDU, kasa TALEBE AÇIK (FR-4.5.10)
  const { rows: due } = await deps.pool.query<{ id: string; vault_id: string }>(
    `SELECT id, vault_id FROM liveness_processes WHERE state = 'SURUYOR' AND ends_at <= $1`,
    [now],
  );
  for (const p of due) {
    try {
      await withTx(deps.pool, (c) => openVault(deps, c, p.vault_id, ProcessTrigger.DOGAL_DONGU, { role: SYSTEM.actorRole, id: null }));
      report.expired++;
    } catch (err) {
      // Dİ-6.1.4: sahip aynı anda onay verdiyse veya belge onaylandıysa geçiş reddedilir; tutarlı son durum korunur.
      report.skipped++;
      // Başka bir hata (ör. eksik veritabanı yetkisi) gizlenmez; diğer kasalar işlendikten sonra bildirilir
      if ((err as { name?: string }).name !== 'TransitionError') failure ??= err;
    }
  }

  // 2) 7., 14., 21., 28. gün kademeleri (FR-4.5.4, FR-4.5.5)
  const { rows: running } = await deps.pool.query<{ id: string; vault_id: string; started_at: Date; ends_at: Date }>(
    `SELECT id, vault_id, started_at, ends_at FROM liveness_processes WHERE state = 'SURUYOR'`,
  );
  for (const p of running) {
    for (const stage of STAGE_DAYS.filter((s) => s > 0)) {
      if (now.getTime() < addDays(new Date(p.started_at), stage).getTime()) continue;
      const sent = await withTx(deps.pool, async (c) => {
        const ins = await c.query(
          `INSERT INTO reminders (process_id, stage, created_at) VALUES ($1, $2, $3)
           ON CONFLICT (process_id, stage) DO NOTHING RETURNING id`,
          [p.id, stage, now],
        );
        if (!ins.rowCount) return false;
        const owner = await ownerEmail(c, p.vault_id);
        const daysLeft = Math.max(0, Math.ceil((new Date(p.ends_at).getTime() - now.getTime()) / DAY_MS));
        await deps.enqueueEmail(c, EmailTemplate.YASAM_KANITI_HATIRLATMA, owner, {
          stage,
          daysLeft,
          vaultShortId: vaultShortId(p.vault_id),
        });
        await deps.audit(c, { ...SYSTEM, event: AuditEvent.SUREC_KADEME, vaultId: p.vault_id, result: AuditResult.BASARILI });
        return true;
      });
      if (sent) report.stageReminders++;
    }
  }

  // 3) İlk hatırlatma: yalnız HAZIR ve son yaşam kanıtı + aralığı geçmiş kasalar (FR-4.5.1, BR-10).
  //    Süreç burada açılmaz; ileti SMTP'ce kabul edilince handleStage0Accepted açar (FR-4.5.2–4.5.3).
  const { rows: overdue } = await deps.pool.query<{ id: string; email: string }>(
    `SELECT v.id, u.email FROM vaults v JOIN users u ON u.id = v.owner_id
     WHERE v.state = 'HAZIR'
       AND u.last_proof_at + make_interval(days => u.interval_days) <= $1
       AND NOT EXISTS (SELECT 1 FROM liveness_processes p WHERE p.vault_id = v.id AND p.state IN ('SURUYOR', 'SURE_DOLDU', 'BELGEYLE_ACILDI'))
       AND NOT EXISTS (SELECT 1 FROM email_outbox o WHERE o.ref = $2 || v.id::text AND o.status = 'BEKLIYOR')`,
    [now, STAGE0_REF],
  );
  for (const v of overdue) {
    await withTx(deps.pool, (c) =>
      deps.enqueueEmail(
        c,
        EmailTemplate.YASAM_KANITI_HATIRLATMA,
        v.email,
        { stage: 0, daysLeft: PROCESS_DAYS, vaultShortId: vaultShortId(v.id) },
        { ref: STAGE0_REF + v.id },
      ),
    );
    report.firstReminders++;
  }

  // 4) Karardan veya iptalden 30 gün sonra ölüm belgesinin içeriği silinir; özet ve karar kalır
  report.purgedDocuments = await withTx(deps.pool, (c) => purgeCertificates(deps, c, now));

  if (failure) throw failure;

  return report;
}

/**
 * İlk hatırlatma SMTP'ce kabul edildi: 30 günlük süreç kabul anında başlar, kasa ONAY SÜRECİNDE olur.
 * Outbox işçisinin işlemi içinde çağrılır.
 */
export async function handleStage0Accepted(deps: SchedulerDeps, c: TxClient, vaultId: string, acceptedAt: Date): Promise<void> {
  // Önce kilit, sonra ayrı sorguyla son yaşam kanıtı: tek sorguda kilit beklenirse sahibin o sırada verdiği
  // onay eski anlık görüntüden okunur ve süreç yanlışlıkla açılırdı.
  await c.query(`SELECT id FROM vaults WHERE id = $1 FOR UPDATE`, [vaultId]);
  const { rows } = await c.query<{ state: string; last_proof_at: Date; interval_days: number }>(
    `SELECT v.state, u.last_proof_at, u.interval_days FROM vaults v JOIN users u ON u.id = v.owner_id WHERE v.id = $1`,
    [vaultId],
  );
  if (!rows.length) return;
  const v = rows[0];
  // Arada sahip onay verdiyse veya kasa artık HAZIR değilse süreç açılmaz
  if (v.state !== 'HAZIR') return;
  if (addDays(new Date(v.last_proof_at), v.interval_days).getTime() > acceptedAt.getTime()) return;

  const ins = await c.query<{ id: string }>(
    `INSERT INTO liveness_processes (vault_id, state, started_at, ends_at)
     VALUES ($1, 'SURUYOR', $2, $3)
     ON CONFLICT (vault_id) WHERE state IN ('SURUYOR', 'SURE_DOLDU', 'BELGEYLE_ACILDI') DO NOTHING RETURNING id`,
    [vaultId, acceptedAt, addDays(acceptedAt, PROCESS_DAYS)],
  );
  if (!ins.rowCount) return;
  await c.query(`INSERT INTO reminders (process_id, stage, created_at) VALUES ($1, 0, $2) ON CONFLICT DO NOTHING`, [
    ins.rows[0].id,
    acceptedAt,
  ]);
  await deps.stateMachine.transition(c, 'vault', vaultId, 'ONAY_SURECINDE');
  await deps.audit(c, { ...SYSTEM, event: AuditEvent.SUREC_BASLAMA, vaultId, result: AuditResult.BASARILI });
}

/** Outbox işçisine verilecek kanca */
export function schedulerOutboxHooks(deps: SchedulerDeps) {
  return {
    async onAccepted(c: TxClient, ref: string, acceptedAt: Date) {
      if (ref.startsWith(STAGE0_REF)) await handleStage0Accepted(deps, c, ref.slice(STAGE0_REF.length), acceptedAt);
    },
  };
}

async function ownerEmail(c: TxClient, vaultId: string): Promise<string> {
  const { rows } = await c.query<{ email: string }>(
    `SELECT u.email FROM vaults v JOIN users u ON u.id = v.owner_id WHERE v.id = $1`,
    [vaultId],
  );
  return rows[0]?.email ?? '';
}
