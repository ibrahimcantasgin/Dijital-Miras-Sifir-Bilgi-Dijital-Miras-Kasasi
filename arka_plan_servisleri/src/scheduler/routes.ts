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
  vaultShortId,
  type LivenessStatus,
  type ProcessDto,
  type Queryable,
  type VaultState,
} from '@dm/shared';
import { withTx, type PoolLike } from '../db.js';
import { addDays } from '../clock.js';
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
  const { rows: procs } = await db.query<{ id: string; vault_id: string; state: ProcessDto['state']; started_at: Date; ends_at: Date }>(
    `SELECT p.id, p.vault_id, p.state, p.started_at, p.ends_at FROM liveness_processes p
     JOIN vaults v ON v.id = p.vault_id
     WHERE v.owner_id = $1 AND p.state IN ('SURUYOR', 'SURE_DOLDU')`,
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
      return {
        vaultId: v.id,
        shortId: vaultShortId(v.id),
        state: v.state,
        process: p
          ? {
              id: p.id,
              state: p.state,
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
        const { rows: procs } = await c.query<{ id: string; vault_id: string }>(
          `SELECT p.id, p.vault_id FROM liveness_processes p JOIN vaults v ON v.id = p.vault_id
           WHERE v.owner_id = $1 AND p.state IN ('SURUYOR', 'SURE_DOLDU')`,
          [auth.userId],
        );
        for (const p of procs) {
          // FR-4.5.7: açık süreç SAHİP TARAFINDAN İPTAL, kasa HAZIR (BR-08)
          await deps.stateMachine.transition(c, 'process', p.id, 'SAHIP_IPTAL');
          await c.query(`UPDATE liveness_processes SET closed_at = $2 WHERE id = $1`, [p.id, now]);
          const { rows: v } = await c.query<{ state: string }>(`SELECT state FROM vaults WHERE id = $1`, [p.vault_id]);
          if ((LOCKED_VAULT_STATES as string[]).includes(v[0].state)) {
            await deps.stateMachine.transition(c, 'vault', p.vault_id, 'HAZIR');
          }
          // FR-4.5.8–4.5.9: açık talepler İPTAL, sunumlar silinir; ilgililere "süreç durduruldu"
          const notify = await deps.cancelOpenClaims(c, p.vault_id);
          for (const email of new Set(notify)) {
            await deps.enqueueEmail(c, EmailTemplate.SUREC_DURDURULDU, email, {
              ownerEmail: auth.email,
              vaultShortId: vaultShortId(p.vault_id),
            });
          }
          await deps.audit(c, {
            event: AuditEvent.SUREC_IPTAL,
            actorRole: 'SAHIP',
            actorId: auth.userId,
            vaultId: p.vault_id,
            result: AuditResult.BASARILI,
          });
        }
        // Henüz gönderilmemiş ilk hatırlatmalar artık gereksiz
        await c.query(
          `UPDATE email_outbox SET status = 'BASARISIZ', vars = '{}'::jsonb
           WHERE status = 'BEKLIYOR' AND ref IN (SELECT $2 || id::text FROM vaults WHERE owner_id = $1)`,
          [auth.userId, STAGE0_REF],
        );
        await c.query(`UPDATE users SET last_proof_at = $2 WHERE id = $1`, [auth.userId, now]);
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
             OR EXISTS (SELECT 1 FROM liveness_processes p WHERE p.vault_id = v.id AND p.state IN ('SURUYOR', 'SURE_DOLDU')))`,
          [auth.userId, LOCKED_VAULT_STATES],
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
