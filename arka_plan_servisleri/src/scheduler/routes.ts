/**
 * Yaşam kanıtı uç noktaları (UC-07, UC-08): GET /liveness/status, POST /liveness/confirm, PUT /settings/interval.
 * backend bu yönlendiriciyi /api altına bağlar ve kimlik doğrulama/yetki ara katmanlarını enjekte eder.
 */
import { Router, type NextFunction, type Request, type RequestHandler, type Response } from 'express';
import {
  AuditEvent,
  AuditResult,
  EmailTemplate,
  ErrorCode,
  INTERVAL_OPTIONS,
  LOCKED_VAULT_STATES,
  OPEN_PROCESS_STATES,
  vaultShortId,
  type CertificateState,
  type LivenessStatus,
  type ProcessDto,
  type Queryable,
  type VaultState,
} from '@dm/shared';
import { withTx, type PoolLike } from '../db.js';
import { addDays } from '../clock.js';
import { cancelCertificates } from './certificates.js';
import { activeHeirEmails, currentTrustees } from './openVault.js';
import { STAGE0_REF, type SchedulerDeps } from './scan.js';

export interface OwnerAuth {
  userId: string;
  email: string;
  sessionId: string;
}

export interface LivenessRouterDeps extends SchedulerDeps {
  pool: PoolLike;
  requireOwner: RequestHandler;
  /** Oturumdaki sahibin ana paroladan türetilmiş doğrulayıcısını denetler (kaba kuvvet sınırıyla). */
  verifyOwnerSecret(db: Queryable, userId: string, authVerifier: string): Promise<boolean>;
  /** Kasanın açık taleplerini İPTAL yapar, sunumlarını siler; bilgilendirilecek adresleri döndürür (FR-4.5.8–4.5.9). */
  cancelOpenClaims(db: Queryable, vaultId: string): Promise<string[]>;
  httpError(status: number, code: ErrorCode): Error;
  getAuth(req: Request): OwnerAuth;
}

type Handler = (req: Request, res: Response) => Promise<void>;
const wrap = (fn: Handler): RequestHandler => (req: Request, res: Response, next: NextFunction) => {
  fn(req, res).catch(next);
};

export async function buildLivenessStatus(db: Queryable, userId: string, now: Date): Promise<LivenessStatus> {
  const { rows: u } = await db.query<{ interval_days: number; last_proof_at: Date }>(
    `SELECT interval_days, last_proof_at FROM users WHERE id = $1`,
    [userId],
  );
  const { rows: vaults } = await db.query<{ id: string; state: VaultState }>(
    `SELECT id, state FROM vaults WHERE owner_id = $1 ORDER BY created_at`,
    [userId],
  );
  const { rows: procs } = await db.query<{ id: string; vault_id: string; state: ProcessDto['state']; trigger: ProcessDto['trigger']; started_at: Date; ends_at: Date }>(
    `SELECT p.id, p.vault_id, p.state, p.trigger, p.started_at, p.ends_at FROM liveness_processes p
     JOIN vaults v ON v.id = p.vault_id
     WHERE v.owner_id = $1 AND p.state = ANY($2::text[])`,
    [userId, OPEN_PROCESS_STATES],
  );
  const { rows: certs } = await db.query<{ id: string; vault_id: string; state: CertificateState; created_at: Date }>(
    `SELECT d.id, d.vault_id, d.state, d.created_at FROM death_certificates d JOIN vaults v ON v.id = d.vault_id
     WHERE v.owner_id = $1 AND d.state IN ('INCELEMEDE', 'ONAYLANDI') ORDER BY d.created_at DESC`,
    [userId],
  );
  const { rows: rems } = procs.length
    ? await db.query<{ process_id: string; stage: number }>(
        `SELECT process_id, stage FROM reminders WHERE process_id = ANY($1::uuid[]) ORDER BY stage`,
        [procs.map((p) => p.id)],
      )
    : { rows: [] as { process_id: string; stage: number }[] };
  const last = new Date(u[0].last_proof_at);
  return {
    intervalDays: u[0].interval_days,
    lastProofAt: last.toISOString(),
    deadline: addDays(last, u[0].interval_days).toISOString(),
    now: now.toISOString(),
    vaults: vaults.map((v) => {
      const p = procs.find((x) => x.vault_id === v.id);
      const d = certs.find((x) => x.vault_id === v.id);
      return {
        vaultId: v.id,
        shortId: vaultShortId(v.id),
        state: v.state,
        certificate: d ? { id: d.id, state: d.state, createdAt: new Date(d.created_at).toISOString() } : null,
        process: p
          ? {
              id: p.id,
              state: p.state,
              trigger: p.trigger,
              startedAt: new Date(p.started_at).toISOString(),
              endsAt: new Date(p.ends_at).toISOString(),
              stagesSent: rems.filter((r) => r.process_id === p.id).map((r) => r.stage),
            }
          : null,
      };
    }),
  };
}

export function createLivenessRouter(deps: LivenessRouterDeps): Router {
  const r = Router();

  r.get(
    '/liveness/status',
    deps.requireOwner,
    wrap(async (req, res) => {
      const auth = deps.getAuth(req);
      res.json(await buildLivenessStatus(deps.pool, auth.userId, deps.clock.now()));
    }),
  );

  /** "Hayattayım — Süreci Durdur": yalnız ana parolayla yeniden kimlik doğrulamadan sonra (FR-4.5.6) */
  r.post(
    '/liveness/confirm',
    deps.requireOwner,
    wrap(async (req, res) => {
      const auth = deps.getAuth(req);
      const ok = await deps.verifyOwnerSecret(deps.pool, auth.userId, String(req.body.authVerifier));
      if (!ok) {
        await deps.audit(deps.pool, {
          event: AuditEvent.YASAM_KANITI,
          actorRole: 'SAHIP',
          actorId: auth.userId,
          result: AuditResult.BASARISIZ,
        });
        throw deps.httpError(401, ErrorCode.GIRIS_HATALI);
      }
      const now = deps.clock.now();
      await withTx(deps.pool, async (c) => {
        // Kilit sırası outbox → kasa → süreç → başvuru → talep; outbox işçisi, tarama ve belge kararı da aynı sırayı izler.
        // Henüz gönderilmemiş ilk hatırlatmalar artık gereksiz
        await c.query(
          `UPDATE email_outbox SET status = 'BASARISIZ', vars = '{}'::jsonb
           WHERE status = 'BEKLIYOR' AND ref IN (SELECT $2 || id::text FROM vaults WHERE owner_id = $1)`,
          [auth.userId, STAGE0_REF],
        );
        // Bütün kasalar kilitlenir: süreci olmayan kasada da o sırada verilen bir belge onayıyla yarış önlenir
        const { rows: vaults } = await c.query<{ id: string; state: VaultState }>(
          `SELECT id, state FROM vaults WHERE owner_id = $1 ORDER BY id FOR UPDATE`,
          [auth.userId],
        );
        await c.query(`UPDATE users SET last_proof_at = $2 WHERE id = $1`, [auth.userId, now]);
        for (const v of vaults) {
          const notify = new Set<string>();
          // İncelenen veya kasayı açmış belge başvurusu artık geçersizdir
          const { rows: certHeirs } = await c.query<{ email: string }>(
            `SELECT h.email FROM death_certificates d JOIN heirs h ON h.id = d.heir_id
             WHERE d.vault_id = $1 AND d.state IN ('INCELEMEDE', 'ONAYLANDI')`,
            [v.id],
          );
          await cancelCertificates(deps, c, { vaultId: v.id, states: ['INCELEMEDE', 'ONAYLANDI'], now, actorRole: 'SAHIP', actorId: auth.userId });
          for (const h of certHeirs) notify.add(h.email);
          // Kasa açıldıysa açılış iletisi alan herkes, talep oluşmamış olsa da haberdar edilir
          if (v.state === 'TALEBE_ACIK') {
            for (const e of await activeHeirEmails(c, v.id)) notify.add(e);
            for (const t of await currentTrustees(c, v.id)) notify.add(t.email);
          }

          const { rows: procs } = await c.query<{ id: string }>(
            `SELECT id FROM liveness_processes WHERE vault_id = $1 AND state = ANY($2::text[])`,
            [v.id, OPEN_PROCESS_STATES],
          );
          for (const p of procs) {
            // FR-4.5.7: açık süreç SAHİP TARAFINDAN İPTAL (BR-08)
            await deps.stateMachine.transition(c, 'process', p.id, 'SAHIP_IPTAL');
            await c.query(`UPDATE liveness_processes SET closed_at = $2 WHERE id = $1`, [p.id, now]);
          }
          if ((LOCKED_VAULT_STATES as string[]).includes(v.state)) await deps.stateMachine.transition(c, 'vault', v.id, 'HAZIR');
          // FR-4.5.8–4.5.9: açık talepler İPTAL, sunumlar silinir
          for (const e of await deps.cancelOpenClaims(c, v.id)) notify.add(e);

          for (const email of notify) {
            await deps.enqueueEmail(c, EmailTemplate.SUREC_DURDURULDU, email, { ownerEmail: auth.email, vaultShortId: vaultShortId(v.id) });
          }
          if (procs.length) {
            await deps.audit(c, {
              event: AuditEvent.SUREC_IPTAL,
              actorRole: 'SAHIP',
              actorId: auth.userId,
              vaultId: v.id,
              result: AuditResult.BASARILI,
            });
          }
        }
        await deps.audit(c, {
          event: AuditEvent.YASAM_KANITI,
          actorRole: 'SAHIP',
          actorId: auth.userId,
          result: AuditResult.BASARILI,
        });
      });
      res.json(await buildLivenessStatus(deps.pool, auth.userId, now));
    }),
  );

  /** FR-4.6.1–4.6.2: 30/60/90/180 gün; onay süreci açıkken (kilitli kasa) 409 */
  r.put(
    '/settings/interval',
    deps.requireOwner,
    wrap(async (req, res) => {
      const auth = deps.getAuth(req);
      const days = Number(req.body.intervalDays);
      if (!(INTERVAL_OPTIONS as readonly number[]).includes(days)) throw deps.httpError(400, ErrorCode.ARALIK_GECERSIZ);
      await withTx(deps.pool, async (c) => {
        const { rows } = await c.query<{ n: string }>(
          `SELECT count(*) AS n FROM vaults v WHERE v.owner_id = $1 AND (v.state = ANY($2::text[])
             OR EXISTS (SELECT 1 FROM liveness_processes p WHERE p.vault_id = v.id AND p.state = ANY($3::text[])))`,
          [auth.userId, LOCKED_VAULT_STATES, OPEN_PROCESS_STATES],
        );
        if (Number(rows[0].n) > 0) throw deps.httpError(409, ErrorCode.SUREC_ACIK);
        await c.query(`UPDATE users SET interval_days = $2 WHERE id = $1`, [auth.userId, days]);
        await deps.audit(c, {
          event: AuditEvent.ARALIK_DEGISIKLIGI,
          actorRole: 'SAHIP',
          actorId: auth.userId,
          result: AuditResult.BASARILI,
        });
      });
      res.json(await buildLivenessStatus(deps.pool, auth.userId, deps.clock.now()));
    }),
  );

  return r;
}
