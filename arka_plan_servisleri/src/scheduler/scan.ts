/**
 * Yaşam sayacı taraması (UC-07, BR-05, BR-06): sahibe kademeli uyarı gönderir, 365 gün dolunca kasaları açar.
 *
 * Zamanlayıcı yalnız durum değiştirir ve bildirim ister; anahtar, parça veya içerik iletmez ve tek başına erişim
 * açamaz (BR-06). Şifreli varlık, parça sunumu ve anahtar kopyası alanlarını okuyamaz (dm_scheduler rolü).
 *
 * Tekrar çalıştırmaya dayanıklıdır: kaç kez çalışırsa çalışsın her uyarı, yaşam kanıtı dönemi başına bir kez gider.
 */
import {
  AuditEvent,
  AuditResult,
  EmailTemplate,
  LIVENESS_DAYS,
  MIN_WARNING_HOURS,
  REMINDER_DAYS,
  livenessDaysLeft,
  reminderStage,
  type AuditPort,
  type Clock,
  type EnqueueEmailPort,
  type StateMachinePort,
} from '@dm/shared';
import { withTx, type PoolLike, type TxClient } from '../db.js';
import { addDays, addMinutes } from '../clock.js';
import { purgeCertificates } from './certificates.js';
import { lockOwnerVaults, reminderRef } from './counter.js';
import { openByExpiry } from './openVault.js';

export interface SchedulerDeps {
  pool: PoolLike;
  clock: Clock;
  stateMachine: StateMachinePort;
  audit: AuditPort['audit'];
  enqueueEmail: EnqueueEmailPort['enqueueEmail'];
}

export interface ScanReport {
  reminders: number;
  openedVaults: number;
  purgedDocuments: number;
}

const SYSTEM = { actorRole: 'ZAMANLAYICI', actorId: null };

export async function runDailyScan(deps: SchedulerDeps): Promise<ScanReport> {
  const report: ScanReport = { reminders: 0, openedVaults: 0, purgedDocuments: 0 };
  const now = deps.clock.now();
  let failure: unknown;

  // Uyarı dönemine girmiş, sayacı işleyen ve en az bir HAZIR kasası olan sahipler
  const { rows: owners } = await deps.pool.query<{ id: string }>(
    `SELECT u.id FROM users u WHERE u.counter_paused_at IS NULL AND u.last_proof_at <= $1
       AND EXISTS (SELECT 1 FROM vaults v WHERE v.owner_id = u.id AND v.state = 'HAZIR')`,
    [addDays(now, Math.max(...REMINDER_DAYS) - LIVENESS_DAYS)],
  );
  for (const o of owners) {
    try {
      await withTx(deps.pool, (c) => checkOwner(deps, c, o.id, now, report));
    } catch (err) {
      // Bir sahipteki hata diğerlerini engellemez; tarama sonunda bildirilir
      failure ??= err;
    }
  }

  // Karardan veya iptalden 30 gün sonra ölüm belgesinin içeriği silinir; özet ve karar kalır
  report.purgedDocuments = await withTx(deps.pool, (c) => purgeCertificates(deps, c, now));

  if (failure) throw failure;
  return report;
}

async function checkOwner(deps: SchedulerDeps, c: TxClient, ownerId: string, now: Date, report: ScanReport): Promise<void> {
  // Önce kilit, sonra ayrı sorguyla sayaç: sahip o sırada giriş yaptıysa yeni değer okunur ve kasa yanlışlıkla açılmaz
  const vaults = await lockOwnerVaults(c, ownerId);
  if (!vaults.some((v) => v.state === 'HAZIR')) return;
  const { rows } = await c.query<{ email: string; last_proof_at: Date; counter_paused_at: Date | null; proof_cycle: number }>(
    `SELECT email, last_proof_at, counter_paused_at, proof_cycle FROM users WHERE id = $1`,
    [ownerId],
  );
  const u = rows[0];
  if (u.counter_paused_at) return;
  const left = livenessDaysLeft(new Date(u.last_proof_at), null, now);

  if (left === 0) {
    const { rowCount: warned } = await c.query(`SELECT 1 FROM liveness_reminders WHERE user_id = $1 AND proof_cycle = $2 AND created_at <= $3 LIMIT 1`, [
      ownerId,
      u.proof_cycle,
      addMinutes(now, -MIN_WARNING_HOURS * 60),
    ]);
    if (warned) {
      report.openedVaults += await openByExpiry(deps, c, { id: ownerId, email: u.email }, vaults);
      return;
    }
  }
  // Süre dolmuş ama hiç uyarı gitmemişse (sunucu haftalarca kapalıysa) önce son uyarı gider, kasa ertesi gün açılır
  const stage = left === 0 ? 1 : reminderStage(left);
  if (stage === null) return;
  const ins = await c.query(
    `INSERT INTO liveness_reminders (user_id, proof_cycle, days_left, created_at) VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING`,
    [ownerId, u.proof_cycle, stage, now],
  );
  if (!ins.rowCount) return;
  await deps.enqueueEmail(c, EmailTemplate.YASAM_KANITI_HATIRLATMA, u.email, { daysLeft: Math.max(1, left) }, { ref: reminderRef(ownerId) });
  await deps.audit(c, { ...SYSTEM, event: AuditEvent.SUREC_KADEME, result: AuditResult.BASARILI });
  report.reminders++;
}
