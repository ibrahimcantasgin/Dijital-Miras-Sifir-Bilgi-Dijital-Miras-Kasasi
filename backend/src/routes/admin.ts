/**
 * Yönetici: denetim günlüğü (UC-12, FR-4.10.5). Salt okunur; tarih, olay türü ve kasa numarasına göre süzülür,
 * sayfa başına 50 kayıt. Kayıtlarda içerik, parça değeri veya e-posta adresi bulunmaz.
 */
import { Router } from 'express';
import { AUDIT_PAGE_SIZE, Role, type AuditItem, type AuditPage } from '@dm/shared';
import type { AppDeps } from '../context.js';
import { wrap } from '../errors.js';
import { requireRole } from '../auth/session.js';

export function adminRouter(deps: AppDeps): Router {
  const r = Router();
  const admin = requireRole(deps.pool, deps.audit, Role.YONETICI);

  r.get(
    '/admin/audit',
    admin,
    wrap(async (req, res) => {
      const q = req.query as Record<string, string | undefined>;
      const where: string[] = [];
      const params: unknown[] = [];
      const add = (sql: string, v: unknown) => {
        params.push(v);
        where.push(sql.replace('?', `$${params.length}`));
      };
      if (q.from) add('at >= ?', new Date(q.from));
      if (q.to) add('at <= ?', new Date(q.to));
      if (q.event) add('event = ?', q.event);
      if (q.vaultId) add('vault_id = ?', q.vaultId);
      const page = Math.max(1, Number(q.page ?? 1));
      const cond = where.length ? `WHERE ${where.join(' AND ')}` : '';
      const { rows: cnt } = await deps.pool.query<{ n: number }>(`SELECT count(*)::int AS n FROM audit_log ${cond}`, params);
      const { rows } = await deps.pool.query<{
        id: string;
        at: Date;
        event: AuditItem['event'];
        actor_role: string;
        actor_id: string | null;
        vault_id: string | null;
        result: AuditItem['result'];
        reason: string | null;
      }>(
        `SELECT id, at, event, actor_role, actor_id, vault_id, result, reason FROM audit_log ${cond}
         ORDER BY at DESC, id DESC LIMIT ${AUDIT_PAGE_SIZE} OFFSET ${(page - 1) * AUDIT_PAGE_SIZE}`,
        params,
      );
      const body: AuditPage = {
        items: rows.map((a) => ({
          id: Number(a.id),
          at: new Date(a.at).toISOString(),
          event: a.event,
          actorRole: a.actor_role,
          actorId: a.actor_id,
          vaultId: a.vault_id,
          result: a.result,
          reason: a.reason,
        })),
        page,
        pageSize: AUDIT_PAGE_SIZE,
        total: cnt[0].n,
      };
      res.json(body);
    }),
  );
  return r;
}
