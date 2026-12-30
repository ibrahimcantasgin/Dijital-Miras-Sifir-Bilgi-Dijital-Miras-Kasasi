/**
 * BR-10: kasa ≥ 1 varlık, ≥ 1 AKTİF yetkili mirasçı, ≥ 2 güvenilir kişi ve sahibin teslim beyanıyla tümü DAĞITILDI
 * güncel sürüm parçalarla HAZIR olur;
 * koşul bozulursa geri TASLAK (FR-4.3.6). Açılmış (TALEBE AÇIK) kasaya dokunulmaz.
 * HAZIR yalnız 2. yol (süre dolması) için koşuldur; ölüm belgesi onayı TASLAK kasayı da açar.
 */
import { AuditEvent, AuditResult, K_MIN, type Queryable, type StateMachinePort } from '@dm/shared';
import type { Audit } from './audit.js';

export interface ReadinessFacts {
  state: string;
  assets: number;
  activeHeirs: number;
  shares: number;
  delivered: number;
  n: number | null;
}

export function isReady(f: ReadinessFacts): boolean {
  return f.assets >= 1 && f.activeHeirs >= 1 && f.n !== null && f.n >= K_MIN && f.shares === f.n && f.delivered === f.shares;
}

export async function readinessFacts(db: Queryable, vaultId: string): Promise<ReadinessFacts> {
  const { rows } = await db.query<ReadinessFacts>(
    `SELECT v.state, v.n,
       (SELECT count(*) FROM assets a WHERE a.vault_id = v.id)::int AS assets,
       (SELECT count(*) FROM grants g WHERE g.vault_id = v.id AND g.state = 'AKTIF')::int AS "activeHeirs",
       (SELECT count(*) FROM shares s WHERE s.vault_id = v.id AND s.key_version = v.key_version AND s.state <> 'GECERSIZ')::int AS shares,
       (SELECT count(*) FROM shares s WHERE s.vault_id = v.id AND s.key_version = v.key_version AND s.state = 'DAGITILDI')::int AS delivered
     FROM vaults v WHERE v.id = $1`,
    [vaultId],
  );
  return rows[0];
}

export async function reevaluateReadiness(
  db: Queryable,
  sm: StateMachinePort,
  audit: Audit,
  vaultId: string,
  actor: { role: string; id: string | null },
): Promise<string> {
  const f = await readinessFacts(db, vaultId);
  const ready = isReady(f);
  let to: string | null = null;
  if (f.state === 'TASLAK' && ready) to = 'HAZIR';
  else if (f.state === 'HAZIR' && !ready) to = 'TASLAK';
  if (!to) return f.state;
  await sm.transition(db, 'vault', vaultId, to);
  await audit(db, {
    event: AuditEvent.KASA_DURUM_DEGISIKLIGI,
    actorRole: actor.role,
    actorId: actor.id,
    vaultId,
    result: AuditResult.BASARILI,
  });
  return to;
}

/** Sahip hayatta olduğunu gösterince açılmış kasa kapanır: koşullar tamsa HAZIR, değilse açılmadan önceki gibi TASLAK */
export async function closeVault(db: Queryable, sm: StateMachinePort, vaultId: string): Promise<void> {
  await sm.transition(db, 'vault', vaultId, isReady(await readinessFacts(db, vaultId)) ? 'HAZIR' : 'TASLAK');
}
