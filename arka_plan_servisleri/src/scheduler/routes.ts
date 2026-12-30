/**
 * Yaşam kanıtı uç noktaları (UC-07): GET /liveness/status, POST /liveness/confirm.
 * backend bu yönlendiriciyi /api altına bağlar ve kimlik doğrulama/yetki ara katmanlarını enjekte eder.
 */
import { Router, type NextFunction, type Request, type RequestHandler, type Response } from 'express';
import {
  AuditEvent,
  AuditResult,
  ErrorCode,
  LIVENESS_DAYS,
  OPEN_PROCESS_STATES,
  livenessDaysLeft,
  vaultShortId,
  type CertificateState,
  type LivenessStatus,
  type ProcessDto,
  type Queryable,
  type VaultState,
} from '@dm/shared';
import { withTx, type PoolLike, type TxClient } from '../db.js';
import { addDays } from '../clock.js';
import type { SchedulerDeps } from './scan.js';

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
  proofOfLife(c: TxClient, owner: { userId: string; email: string }): Promise<void>;
  httpError(status: number, code: ErrorCode): Error;
  getAuth(req: Request): OwnerAuth;
}

type Handler = (req: Request, res: Response) => Promise<void>;
const wrap = (fn: Handler): RequestHandler => (req: Request, res: Response, next: NextFunction) => {
  fn(req, res).catch(next);
};

export async function buildLivenessStatus(db: Queryable, userId: string, now: Date): Promise<LivenessStatus> {
  const { rows: u } = await db.query<{ last_proof_at: Date; counter_paused_at: Date | null; proof_cycle: number }>(
    `SELECT last_proof_at, counter_paused_at, proof_cycle FROM users WHERE id = $1`,
    [userId],
  );
  const { rows: vaults } = await db.query<{ id: string; state: VaultState }>(`SELECT id, state FROM vaults WHERE owner_id = $1 ORDER BY created_at`, [userId]);
  const { rows: procs } = await db.query<{ id: string; vault_id: string; state: ProcessDto['state']; trigger: ProcessDto['trigger']; opened_at: Date }>(
    `SELECT p.id, p.vault_id, p.state, p.trigger, p.opened_at FROM liveness_processes p JOIN vaults v ON v.id = p.vault_id
     WHERE v.owner_id = $1 AND p.state = ANY($2::text[])`,
    [userId, OPEN_PROCESS_STATES],
  );
  const { rows: certs } = await db.query<{ id: string; state: CertificateState; created_at: Date }>(
    `SELECT id, state, created_at FROM death_certificates WHERE owner_id = $1 AND state IN ('INCELEMEDE', 'ONAYLANDI') ORDER BY created_at DESC LIMIT 1`,
    [userId],
  );
  const { rows: rems } = await db.query<{ days_left: number }>(
    `SELECT days_left FROM liveness_reminders WHERE user_id = $1 AND proof_cycle = $2 ORDER BY days_left DESC`,
    [userId, u[0].proof_cycle],
  );
  const last = new Date(u[0].last_proof_at);
  const paused = u[0].counter_paused_at ? new Date(u[0].counter_paused_at) : null;
  return {
    totalDays: LIVENESS_DAYS,
    daysLeft: livenessDaysLeft(last, paused, now),
    lastProofAt: last.toISOString(),
    deadline: addDays(last, LIVENESS_DAYS).toISOString(),
    pausedAt: paused?.toISOString() ?? null,
    remindersSent: rems.map((r) => r.days_left),
    certificate: certs.length ? { id: certs[0].id, state: certs[0].state, createdAt: new Date(certs[0].created_at).toISOString() } : null,
    now: now.toISOString(),
    vaults: vaults.map((v) => {
      const p = procs.find((x) => x.vault_id === v.id);
      return {
        vaultId: v.id,
        shortId: vaultShortId(v.id),
        state: v.state,
        process: p ? { id: p.id, state: p.state, trigger: p.trigger, openedAt: new Date(p.opened_at).toISOString() } : null,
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

  /** "Hayattayım": açık oturumda da yalnız ana parolayla yeniden doğrulamadan sonra (FR-4.5.6) */
  r.post(
    '/liveness/confirm',
    deps.requireOwner,
    wrap(async (req, res) => {
      const auth = deps.getAuth(req);
      if (!(await deps.verifyOwnerSecret(deps.pool, auth.userId, String(req.body.authVerifier)))) {
        await deps.audit(deps.pool, { event: AuditEvent.YASAM_KANITI, actorRole: 'SAHIP', actorId: auth.userId, result: AuditResult.BASARISIZ });
        throw deps.httpError(401, ErrorCode.GIRIS_HATALI);
      }
      await withTx(deps.pool, (c) => deps.proofOfLife(c, auth));
      res.json(await buildLivenessStatus(deps.pool, auth.userId, deps.clock.now()));
    }),
  );

  return r;
}
