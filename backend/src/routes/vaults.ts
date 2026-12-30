/**
 * Kasa, varlık, mirasçı, yetki, eşik ve parça uçları (UC-02…UC-06).
 * BR-01: bu kayıtları yalnız kasanın sahibi belirler; başka kullanıcıya 403 (FR-4.3.4, NFR-5.2.3).
 * BR-09: kasa TALEBE AÇIK iken (kilitli) değişiklik isteği 409.
 */
import { Router } from 'express';
import { cancelCertificates, resumeCounter } from '@dm/background';
import {
  AuditEvent,
  AuditResult,
  EmailTemplate,
  ErrorCode,
  LOCKED_VAULT_STATES,
  OPEN_PROCESS_STATES,
  Role,
  isValidFullName,
  isValidPhone,
  isValidThreshold,
  normalizeEmail,
  normalizeFullName,
  vaultShortId,
  type AssetDto,
  type HeirDto,
  type ProcessDto,
  type Queryable,
  type ShareDto,
  type TrusteeShareInput,
  type VaultDetail,
  type VaultState,
  type VaultSummary,
} from '@dm/shared';
import type { AppDeps } from '../context.js';
import { ApiError, wrap } from '../errors.js';
import { b64, fromB64, isUniqueViolation, withTx } from '../db.js';
import { getAuth, requireRole } from '../auth/session.js';
import { reevaluateReadiness } from '../readiness.js';
import { RELEASE_KEY_BYTES } from '../releaseKey.js';

interface VaultRow {
  id: string;
  owner_id: string;
  name_enc: Buffer;
  wrapped_key: Buffer;
  state: VaultState;
  key_version: number;
  k: number | null;
  n: number | null;
  release_key: Buffer | null;
  created_at: Date;
}

const VAULT_SUMMARY_SQL = `
  SELECT v.*,
    (SELECT count(*) FROM assets a WHERE a.vault_id = v.id)::int AS asset_count,
    (SELECT count(*) FROM grants g WHERE g.vault_id = v.id AND g.state = 'AKTIF')::int AS active_heir_count,
    (SELECT count(*) FROM shares s WHERE s.vault_id = v.id AND s.key_version = v.key_version AND s.state = 'DAGITILDI')::int AS delivered_share_count
  FROM vaults v`;

type SummaryRow = VaultRow & { asset_count: number; active_heir_count: number; delivered_share_count: number };

function toSummary(r: SummaryRow): VaultSummary {
  return {
    id: r.id,
    shortId: vaultShortId(r.id),
    nameEnc: b64(r.name_enc),
    wrappedKey: b64(r.wrapped_key),
    state: r.state,
    keyVersion: r.key_version,
    k: r.k,
    n: r.n,
    assetCount: r.asset_count,
    activeHeirCount: r.active_heir_count,
    deliveredShareCount: r.delivered_share_count,
    releaseReady: r.release_key !== null,
    createdAt: new Date(r.created_at).toISOString(),
  };
}

export async function vaultSummary(db: Queryable, vaultId: string): Promise<VaultSummary> {
  const { rows } = await db.query<SummaryRow>(`${VAULT_SUMMARY_SQL} WHERE v.id = $1`, [vaultId]);
  return toSummary(rows[0]);
}

interface HeirRow {
  id: string;
  email: string;
  name_enc: Buffer;
  grant: HeirDto['grant'];
}
const HEIR_SQL = `SELECT h.id, h.email, h.name_enc, g.state AS grant FROM heirs h JOIN grants g ON g.heir_id = h.id`;
const toHeir = (h: HeirRow): HeirDto => ({
  id: h.id,
  email: h.email,
  nameEnc: b64(h.name_enc),
  grant: h.grant,
});
async function heirById(db: Queryable, vaultId: string, heirId: string): Promise<HeirRow> {
  const { rows } = await db.query<HeirRow>(`${HEIR_SQL} WHERE h.id = $1 AND h.vault_id = $2`, [heirId, vaultId]);
  if (!rows.length) throw new ApiError(403, ErrorCode.YETKI_YOK);
  return rows[0];
}

export async function vaultDetail(db: Queryable, vaultId: string): Promise<VaultDetail> {
  const summary = await vaultSummary(db, vaultId);
  const { rows: heirs } = await db.query<HeirRow>(`${HEIR_SQL} WHERE h.vault_id = $1 ORDER BY h.created_at`, [vaultId]);
  const { rows: shares } = await db.query<{
    idx: number;
    key_version: number;
    state: ShareDto['state'];
    email: string;
    name_enc: Buffer;
    full_name: string | null;
    phone: string | null;
    commitment: string;
  }>(
    `SELECT s.idx, s.key_version, s.state, t.email, t.name_enc, t.full_name, t.phone, s.commitment
     FROM shares s JOIN trustees t ON t.id = s.trustee_id
     WHERE s.vault_id = $1 AND s.key_version = $2 ORDER BY s.idx`,
    [vaultId, summary.keyVersion],
  );
  const { rows: procs } = await db.query<{ id: string; state: ProcessDto['state']; trigger: ProcessDto['trigger']; opened_at: Date }>(
    `SELECT id, state, trigger, opened_at FROM liveness_processes WHERE vault_id = $1 AND state = ANY($2::text[])`,
    [vaultId, OPEN_PROCESS_STATES],
  );
  const process: ProcessDto | null = procs.length
    ? { id: procs[0].id, state: procs[0].state, trigger: procs[0].trigger, openedAt: new Date(procs[0].opened_at).toISOString() }
    : null;
  return {
    ...summary,
    heirs: heirs.map(toHeir),
    shares: shares.map((s) => ({
      index: s.idx,
      keyVersion: s.key_version,
      state: s.state,
      trusteeEmail: s.email,
      trusteeNameEnc: b64(s.name_enc),
      trusteeFullName: s.full_name,
      trusteePhone: s.phone,
      commitment: s.commitment,
    })),
    process,
  };
}

/** Sahiplik denetimi: kasa yoksa veya başkasınınsa 403 (kasa varlığı sızdırılmaz). İsteğe bağlı satır kilidi. */
async function ownedVault(deps: AppDeps, db: Queryable, vaultId: string, userId: string, lock = false): Promise<VaultRow> {
  const { rows } = await db.query<VaultRow>(`SELECT * FROM vaults WHERE id = $1 ${lock ? 'FOR UPDATE' : ''}`, [vaultId]);
  if (!rows.length || rows[0].owner_id !== userId) {
    // Ret kaydı işlem dışından yazılır; işlem geri alınsa da kayıt kalır
    await deps.audit(deps.pool, {
      event: AuditEvent.YETKISIZ_ERISIM,
      actorRole: Role.SAHIP,
      actorId: userId,
      vaultId: rows.length ? vaultId : null,
      result: AuditResult.REDDEDILDI,
      reason: ErrorCode.YETKI_YOK,
    });
    throw new ApiError(403, ErrorCode.YETKI_YOK);
  }
  return rows[0];
}

function assertUnlocked(v: VaultRow) {
  if ((LOCKED_VAULT_STATES as string[]).includes(v.state)) throw new ApiError(409, ErrorCode.KASA_KILITLI);
}

/** Kasa anahtarının açılış anahtarıyla şifreli kopyası (belge yolu) */
function readReleaseKey(value: unknown): Buffer {
  const buf = fromB64(String(value ?? ''));
  if (buf.length !== RELEASE_KEY_BYTES) throw new ApiError(400, ErrorCode.DOGRULAMA_HATASI, 'Açılış anahtarı kopyası geçersiz.');
  return buf;
}

/** Parça listesinin biçim denetimi: N kişi, indeksler 1..N, e-postalar benzersiz, 2 ≤ K ≤ N ≤ 10 */
function validateTrustees(k: number, trustees: TrusteeShareInput[]) {
  const n = trustees.length;
  if (!isValidThreshold(k, n)) throw new ApiError(400, ErrorCode.ESIK_GECERSIZ);
  const idx = trustees.map((t) => t.index).sort((a, b) => a - b);
  if (idx.some((v, i) => v !== i + 1)) throw new ApiError(400, ErrorCode.DOGRULAMA_HATASI, 'Parça indeksleri 1’den N’ye kadar olmalıdır.');
  const emails = new Set(trustees.map((t) => normalizeEmail(t.email)));
  if (emails.size !== n) throw new ApiError(400, ErrorCode.DOGRULAMA_HATASI, 'Her güvenilir kişiye bir parça verilir; e-postalar farklı olmalıdır.');
  for (const t of trustees) {
    if (!isValidFullName(normalizeFullName(t.fullName))) {
      throw new ApiError(400, ErrorCode.DOGRULAMA_HATASI, 'Güvenilir kişinin adı yalnız harf, boşluk, nokta, kesme işareti ve tire içerebilir.');
    }
    if (t.phone?.trim() && !isValidPhone(t.phone.trim())) throw new ApiError(400, ErrorCode.DOGRULAMA_HATASI, 'Geçerli bir telefon numarası girin.');
  }
}

async function insertTrusteeShares(deps: AppDeps, db: Queryable, vaultId: string, keyVersion: number, trustees: TrusteeShareInput[]) {
  const now = deps.clock.now();
  for (const t of trustees) {
    const email = normalizeEmail(t.email);
    const { rows } = await db.query<{ id: string }>(
      `INSERT INTO trustees (vault_id, email, name_enc, created_at, full_name, phone) VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT (vault_id, email) DO UPDATE SET name_enc = EXCLUDED.name_enc, full_name = EXCLUDED.full_name, phone = EXCLUDED.phone
       RETURNING id`,
      [vaultId, email, fromB64(t.nameEnc), now, normalizeFullName(t.fullName), t.phone?.trim() || null],
    );
    await db.query(
      `INSERT INTO shares (vault_id, key_version, idx, trustee_id, commitment, state, created_at)
       VALUES ($1, $2, $3, $4, $5, 'DAGITIM_BEKLIYOR', $6)`,
      [vaultId, keyVersion, t.index, rows[0].id, t.commitment, now],
    );
  }
}

export function vaultsRouter(deps: AppDeps): Router {
  const r = Router();
  const { pool, clock, audit, sm } = deps;
  const owner = requireRole(pool, audit, Role.SAHIP);
  const actor = (userId: string) => ({ role: Role.SAHIP, id: userId });

  r.get(
    '/vaults',
    owner,
    wrap(async (req, res) => {
      const auth = getAuth(req);
      const { rows } = await pool.query<SummaryRow>(`${VAULT_SUMMARY_SQL} WHERE v.owner_id = $1 ORDER BY v.created_at`, [auth.userId]);
      res.json(rows.map(toSummary));
    }),
  );

  // UC-02: tarayıcı kasa anahtarını üretir, adı şifreler, anahtarı sarmalar; kasa TASLAK kaydedilir
  r.post(
    '/vaults',
    owner,
    wrap(async (req, res) => {
      const auth = getAuth(req);
      const id = await withTx(pool, async (c) => {
        const now = clock.now();
        const { rows } = await c.query<{ id: string }>(
          `INSERT INTO vaults (owner_id, name_enc, wrapped_key, state, key_version, created_at, updated_at, release_key)
           VALUES ($1, $2, $3, 'TASLAK', 1, $4, $4, $5) RETURNING id`,
          [auth.userId, fromB64(req.body.nameEnc), fromB64(req.body.wrappedKey), now, readReleaseKey(req.body.releaseKey)],
        );
        await audit(c, { event: AuditEvent.KASA_OLUSTURMA, actorRole: Role.SAHIP, actorId: auth.userId, vaultId: rows[0].id, result: AuditResult.BASARILI });
        return rows[0].id;
      });
      res.status(201).json(await vaultSummary(pool, id));
    }),
  );

  // Belge yolu: tarayıcı kasa anahtarının kopyasını bu açık anahtarla şifreler
  r.get(
    '/release-key',
    owner,
    wrap(async (_req, res) => {
      res.json({ publicKey: await deps.releaseKeys.publicKey() });
    }),
  );

  // Eski sürümde oluşturulmuş kasaya, sahip girince tarayıcısı eksik kopyayı ekler
  r.put(
    '/vaults/:id/release-key',
    owner,
    wrap(async (req, res) => {
      const auth = getAuth(req);
      await withTx(pool, async (c) => {
        const v = await ownedVault(deps, c, req.params.id, auth.userId!, true);
        assertUnlocked(v);
        if (req.body.keyVersion !== v.key_version) throw new ApiError(409, ErrorCode.SURUM_UYUSMAZ);
        await c.query(`UPDATE vaults SET release_key = $2 WHERE id = $1`, [v.id, readReleaseKey(req.body.releaseKey)]);
      });
      res.json({ ok: true });
    }),
  );

  r.get(
    '/vaults/:id',
    owner,
    wrap(async (req, res) => {
      const auth = getAuth(req);
      await ownedVault(deps, pool, req.params.id, auth.userId!);
      res.json(await vaultDetail(pool, req.params.id));
    }),
  );

  r.get(
    '/vaults/:id/assets',
    owner,
    wrap(async (req, res) => {
      const auth = getAuth(req);
      await ownedVault(deps, pool, req.params.id, auth.userId!);
      const { rows } = await pool.query<{ id: string; iv: Buffer; blob: Buffer; key_version: number; created_at: Date }>(
        `SELECT id, iv, blob, key_version, created_at FROM assets WHERE vault_id = $1 ORDER BY created_at`,
        [req.params.id],
      );
      res.json(rows.map((a): AssetDto => ({ id: a.id, iv: b64(a.iv), blob: b64(a.blob), keyVersion: a.key_version, createdAt: new Date(a.created_at).toISOString() })));
    }),
  );

  // UC-03: şifreli varlık ekle. FR-4.2.5: aynı Idempotency-Key ile en fazla bir kayıt; FR-4.2.7: kilitliyken 409
  r.post(
    '/vaults/:id/assets',
    owner,
    wrap(async (req, res) => {
      const auth = getAuth(req);
      const key = String(req.header('Idempotency-Key'));
      const result = await withTx(pool, async (c) => {
        const v = await ownedVault(deps, c, req.params.id, auth.userId!, true);
        const existing = await c.query<{ id: string; iv: Buffer; blob: Buffer; key_version: number; created_at: Date }>(
          `SELECT id, iv, blob, key_version, created_at FROM assets WHERE vault_id = $1 AND idempotency_key = $2`,
          [v.id, key],
        );
        if (existing.rows.length) return { status: 200, row: existing.rows[0] };
        assertUnlocked(v);
        const { rows } = await c.query<{ id: string; iv: Buffer; blob: Buffer; key_version: number; created_at: Date }>(
          `INSERT INTO assets (vault_id, iv, blob, key_version, idempotency_key, created_at)
           VALUES ($1, $2, $3, $4, $5, $6) RETURNING id, iv, blob, key_version, created_at`,
          [v.id, fromB64(req.body.iv), fromB64(req.body.blob), v.key_version, key, clock.now()],
        );
        await audit(c, { event: AuditEvent.VARLIK_OLUSTURMA, actorRole: Role.SAHIP, actorId: auth.userId, vaultId: v.id, result: AuditResult.BASARILI });
        await reevaluateReadiness(c, sm, audit, v.id, actor(auth.userId!));
        return { status: 201, row: rows[0] };
      });
      const a = result.row;
      res.status(result.status).json({ id: a.id, iv: b64(a.iv), blob: b64(a.blob), keyVersion: a.key_version, createdAt: new Date(a.created_at).toISOString() });
    }),
  );

  // UC-04: mirasçı belirle (FR-4.3.1–4.3.3, FR-4.3.7)
  r.post(
    '/vaults/:id/heirs',
    owner,
    wrap(async (req, res) => {
      const auth = getAuth(req);
      const email = normalizeEmail(req.body.email);
      const heir = await withTx(pool, async (c) => {
        const v = await ownedVault(deps, c, req.params.id, auth.userId!, true);
        assertUnlocked(v);
        const now = clock.now();
        let id: string;
        try {
          await c.query('SAVEPOINT heir_insert');
          const ins = await c.query<{ id: string }>(
            `INSERT INTO heirs (vault_id, email, name_enc, created_at) VALUES ($1, $2, $3, $4) RETURNING id`,
            [v.id, email, fromB64(req.body.nameEnc), now],
          );
          id = ins.rows[0].id;
        } catch (err) {
          if (isUniqueViolation(err)) {
            await c.query('ROLLBACK TO SAVEPOINT heir_insert');
            throw new ApiError(409, ErrorCode.MIRASCI_MEVCUT);
          }
          throw err;
        }
        await c.query(`INSERT INTO grants (heir_id, vault_id, state, updated_at) VALUES ($1, $2, 'YOK', $3)`, [id, v.id, now]);
        // FR-4.3.3 / Dİ-6.1.8: içeriksiz bilgilendirme; kimin ve hangi amaçla kaydettiği + aydınlatma bağlantısı
        await deps.enqueueEmail(c, EmailTemplate.MIRASCI_BILGILENDIRME, email, { ownerEmail: auth.email, vaultShortId: vaultShortId(v.id) });
        await audit(c, { event: AuditEvent.MIRASCI_EKLEME, actorRole: Role.SAHIP, actorId: auth.userId, vaultId: v.id, result: AuditResult.BASARILI });
        return toHeir(await heirById(c, v.id, id));
      });
      res.status(201).json(heir);
    }),
  );

  /** Mirasçı silinir, e-postası değişir veya yetkisi alınırsa incelemedeki başvurusu düşer ve sayaç sürer */
  async function cancelHeirCertificate(c: Queryable, heirId: string, userId: string) {
    const now = clock.now();
    const n = await cancelCertificates({ stateMachine: sm, audit }, c, { ownerId: userId, heirId, states: ['INCELEMEDE'], now, actorRole: Role.SAHIP, actorId: userId });
    if (n) await resumeCounter({ audit }, c, userId, now);
  }

  r.put(
    '/vaults/:id/heirs/:hid',
    owner,
    wrap(async (req, res) => {
      const auth = getAuth(req);
      const email = normalizeEmail(req.body.email);
      const heir = await withTx(pool, async (c) => {
        const v = await ownedVault(deps, c, req.params.id, auth.userId!, true);
        assertUnlocked(v);
        const h = await heirById(c, v.id, req.params.hid);
        try {
          await c.query(`UPDATE heirs SET email = $2, name_enc = $3 WHERE id = $1`, [h.id, email, fromB64(req.body.nameEnc)]);
        } catch (err) {
          if (isUniqueViolation(err)) throw new ApiError(409, ErrorCode.MIRASCI_MEVCUT);
          throw err;
        }
        if (h.email !== email) {
          await cancelHeirCertificate(c, h.id, auth.userId!);
          await deps.enqueueEmail(c, EmailTemplate.MIRASCI_BILGILENDIRME, email, { ownerEmail: auth.email, vaultShortId: vaultShortId(v.id) });
        }
        await audit(c, { event: AuditEvent.MIRASCI_DUZENLEME, actorRole: Role.SAHIP, actorId: auth.userId, vaultId: v.id, result: AuditResult.BASARILI });
        return toHeir(await heirById(c, v.id, h.id));
      });
      res.json(heir);
    }),
  );

  // Mirasçı sil: son yetkili mirasçı silinirse kasa TASLAK'a döner
  r.delete(
    '/vaults/:id/heirs/:hid',
    owner,
    wrap(async (req, res) => {
      const auth = getAuth(req);
      await withTx(pool, async (c) => {
        const v = await ownedVault(deps, c, req.params.id, auth.userId!, true);
        assertUnlocked(v);
        const h = await heirById(c, v.id, req.params.hid);
        await cancelHeirCertificate(c, h.id, auth.userId!);
        await c.query(`DELETE FROM heirs WHERE id = $1`, [h.id]);
        await audit(c, { event: AuditEvent.MIRASCI_SILME, actorRole: Role.SAHIP, actorId: auth.userId, vaultId: v.id, result: AuditResult.BASARILI });
        await reevaluateReadiness(c, sm, audit, v.id, actor(auth.userId!));
      });
      res.json({ ok: true });
    }),
  );

  // UC-05: kasa erişim yetkisi ver / geri al (FR-4.3.5–4.3.7)
  const setGrant = (to: 'AKTIF' | 'GERI_ALINDI') =>
    wrap(async (req, res) => {
      const auth = getAuth(req);
      const heir = await withTx(pool, async (c) => {
        const v = await ownedVault(deps, c, req.params.id, auth.userId!, true);
        assertUnlocked(v);
        const h = await heirById(c, v.id, req.params.hid);
        await sm.transition(c, 'grant', h.id, to);
        if (to === 'GERI_ALINDI') {
          await cancelHeirCertificate(c, h.id, auth.userId!);
        }
        await audit(c, { event: AuditEvent.YETKI_DEGISIKLIGI, actorRole: Role.SAHIP, actorId: auth.userId, vaultId: v.id, result: AuditResult.BASARILI });
        await reevaluateReadiness(c, sm, audit, v.id, actor(auth.userId!));
        return toHeir(await heirById(c, v.id, h.id));
      });
      res.json(heir);
    });
  r.put('/vaults/:id/heirs/:hid/grant', owner, setGrant('AKTIF'));
  r.delete('/vaults/:id/heirs/:hid/grant', owner, setGrant('GERI_ALINDI'));

  // FR-4.4.1: K/N eşiği
  r.put(
    '/vaults/:id/threshold',
    owner,
    wrap(async (req, res) => {
      const auth = getAuth(req);
      const { k, n } = req.body as { k: number; n: number };
      await withTx(pool, async (c) => {
        const v = await ownedVault(deps, c, req.params.id, auth.userId!, true);
        assertUnlocked(v);
        if (!isValidThreshold(k, n)) throw new ApiError(400, ErrorCode.ESIK_GECERSIZ);
        const { rows } = await c.query<{ n: number }>(
          `SELECT count(*)::int AS n FROM shares WHERE vault_id = $1 AND key_version = $2 AND state <> 'GECERSIZ'`,
          [v.id, v.key_version],
        );
        if (rows[0].n > 0 && (v.k !== k || v.n !== n)) {
          throw new ApiError(409, ErrorCode.DURUM_UYGUN_DEGIL, 'Parçalar oluşturulmuş. Eşiği değiştirmek için parçaları yeniden oluşturun.');
        }
        await c.query(`UPDATE vaults SET k = $2, n = $3, updated_at = $4 WHERE id = $1`, [v.id, k, n, clock.now()]);
        await audit(c, { event: AuditEvent.ESIK_DEGISIKLIGI, actorRole: Role.SAHIP, actorId: auth.userId, vaultId: v.id, result: AuditResult.BASARILI });
      });
      res.json(await vaultSummary(pool, req.params.id));
    }),
  );

  // UC-06: ilk parça dağıtımı. Sunucuya yalnız taahhüt özetleri ve eşleşmeler gelir (FR-4.4.4–4.4.5).
  r.post(
    '/vaults/:id/shares',
    owner,
    wrap(async (req, res) => {
      const auth = getAuth(req);
      const { keyVersion, k, trustees } = req.body as { keyVersion: number; k: number; trustees: TrusteeShareInput[] };
      await withTx(pool, async (c) => {
        const v = await ownedVault(deps, c, req.params.id, auth.userId!, true);
        assertUnlocked(v);
        validateTrustees(k, trustees);
        if (keyVersion !== v.key_version) throw new ApiError(409, ErrorCode.SURUM_UYUSMAZ);
        const { rows } = await c.query<{ n: number }>(`SELECT count(*)::int AS n FROM shares WHERE vault_id = $1`, [v.id]);
        if (rows[0].n > 0) {
          throw new ApiError(409, ErrorCode.DURUM_UYGUN_DEGIL, 'Parçalar önceden oluşturulmuş. Yeniden dağıtım için parçaları yeniden oluşturun.');
        }
        await c.query(`UPDATE vaults SET k = $2, n = $3, updated_at = $4 WHERE id = $1`, [v.id, k, trustees.length, clock.now()]);
        await insertTrusteeShares(deps, c, v.id, v.key_version, trustees);
        await audit(c, { event: AuditEvent.PARCA_DAGITIMI, actorRole: Role.SAHIP, actorId: auth.userId, vaultId: v.id, result: AuditResult.BASARILI });
        await reevaluateReadiness(c, sm, audit, v.id, actor(auth.userId!));
      });
      res.status(201).json(await vaultDetail(pool, req.params.id));
    }),
  );

  // UC-06 adım 3: kart elden teslim edildi → DAĞITILDI; güvenilir kişiye parça içermeyen bilgilendirme
  r.post(
    '/vaults/:id/shares/:idx/delivered',
    owner,
    wrap(async (req, res) => {
      const auth = getAuth(req);
      await withTx(pool, async (c) => {
        const v = await ownedVault(deps, c, req.params.id, auth.userId!, true);
        assertUnlocked(v);
        // Teslim beyanı olmadan parça DAĞITILDI sayılmaz
        if (req.body?.handedOver !== true) throw new ApiError(422, ErrorCode.TESLIM_BEYANI_GEREKLI);
        const { rows } = await c.query<{ id: string; state: string; email: string; idx: number }>(
          `SELECT s.id, s.state, t.email, s.idx FROM shares s JOIN trustees t ON t.id = s.trustee_id
           WHERE s.vault_id = $1 AND s.key_version = $2 AND s.idx = $3`,
          [v.id, v.key_version, Number(req.params.idx)],
        );
        if (!rows.length) throw new ApiError(404, ErrorCode.BULUNAMADI);
        const s = rows[0];
        if (s.state === 'DAGITILDI') return;
        await sm.transition(c, 'share', s.id, 'DAGITILDI');
        await c.query(`UPDATE shares SET delivered_at = $2 WHERE id = $1`, [s.id, clock.now()]);
        await deps.enqueueEmail(c, EmailTemplate.GUVENILIR_KISI_BILGILENDIRME, s.email, {
          ownerEmail: auth.email,
          vaultShortId: vaultShortId(v.id),
          keyVersion: v.key_version,
          index: s.idx,
        });
        await audit(c, { event: AuditEvent.PARCA_TESLIM, actorRole: Role.SAHIP, actorId: auth.userId, vaultId: v.id, result: AuditResult.BASARILI });
        await reevaluateReadiness(c, sm, audit, v.id, actor(auth.userId!));
      });
      res.json(await vaultDetail(pool, req.params.id));
    }),
  );

  // UC-06 A2: yeniden dağıtım. Yeni anahtar, yeniden şifrelenmiş varlıklar ve yeni özetler tek işlemde (FR-4.4.7–4.4.9)
  r.put(
    '/vaults/:id/rekey',
    owner,
    wrap(async (req, res) => {
      const auth = getAuth(req);
      const body = req.body as {
        newKeyVersion: number;
        wrappedKey: string;
        nameEnc: string;
        k: number;
        assets: { id: string; iv: string; blob: string }[];
        releaseKey: string;
        heirs: { id: string; nameEnc: string }[];
        trustees: TrusteeShareInput[];
      };
      await withTx(pool, async (c) => {
        const v = await ownedVault(deps, c, req.params.id, auth.userId!, true);
        assertUnlocked(v);
        validateTrustees(body.k, body.trustees);
        if (body.newKeyVersion !== v.key_version + 1) throw new ApiError(409, ErrorCode.SURUM_UYUSMAZ);
        const sameSet = async (table: 'assets' | 'heirs', given: string[]) => {
          const { rows } = await c.query<{ id: string }>(`SELECT id FROM ${table} WHERE vault_id = $1`, [v.id]);
          const have = new Set(rows.map((r) => r.id));
          return have.size === new Set(given).size && given.every((id) => have.has(id));
        };
        // Tüm varlıklar ve adlar yeni anahtarla yeniden şifrelenmiş olmalı; eksik varsa eski anahtarla kalırdı
        if (!(await sameSet('assets', body.assets.map((a) => a.id))) || !(await sameSet('heirs', body.heirs.map((h) => h.id)))) {
          throw new ApiError(409, ErrorCode.SURUM_UYUSMAZ);
        }
        const now = clock.now();
        await c.query(
          `UPDATE vaults SET wrapped_key = $2, name_enc = $3, key_version = $4, k = $5, n = $6, updated_at = $7, release_key = $8 WHERE id = $1`,
          [v.id, fromB64(body.wrappedKey), fromB64(body.nameEnc), body.newKeyVersion, body.k, body.trustees.length, now, readReleaseKey(body.releaseKey)],
        );
        for (const a of body.assets) {
          await c.query(`UPDATE assets SET iv = $2, blob = $3, key_version = $4 WHERE id = $1`, [a.id, fromB64(a.iv), fromB64(a.blob), body.newKeyVersion]);
        }
        for (const h of body.heirs) {
          await c.query(`UPDATE heirs SET name_enc = $2 WHERE id = $1`, [h.id, fromB64(h.nameEnc)]);
        }
        // FR-4.4.8: eski sürüm parçaları GEÇERSİZ
        const { rows: old } = await c.query<{ id: string }>(`SELECT id FROM shares WHERE vault_id = $1 AND state <> 'GECERSIZ'`, [v.id]);
        for (const s of old) await sm.transition(c, 'share', s.id, 'GECERSIZ');
        await insertTrusteeShares(deps, c, v.id, body.newKeyVersion, body.trustees);
        // Listeden çıkarılan kişinin düz adı ve telefonu artık gerekmez
        await c.query(`UPDATE trustees SET full_name = NULL, phone = NULL WHERE vault_id = $1 AND NOT (email = ANY($2::text[]))`, [
          v.id,
          body.trustees.map((t) => normalizeEmail(t.email)),
        ]);
        await audit(c, { event: AuditEvent.ANAHTAR_YENILEME, actorRole: Role.SAHIP, actorId: auth.userId, vaultId: v.id, result: AuditResult.BASARILI });
        // Kasa dağıtım bitene kadar TASLAK
        await reevaluateReadiness(c, sm, audit, v.id, actor(auth.userId!));
      });
      res.json(await vaultDetail(pool, req.params.id));
    }),
  );

  return r;
}
