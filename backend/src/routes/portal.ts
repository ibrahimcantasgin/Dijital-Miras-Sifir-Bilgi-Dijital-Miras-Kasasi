/**
 * Mirasçı portalı ve güvenilir kişi uçları (UC-09, UC-10, UC-11). Giriş OTP iledir (rol PORTAL).
 * BR-07: görüntüleme için (a) kasa TALEBE AÇIK, (b) yetki AKTİF, (c) talep ERİŞİME HAZIR,
 * (d) güncel sürümden ≥ K farklı geçerli parça, (e) OTP ile giriş yapmış talep sahibi birlikte gerekir;
 * (f) taahhüt ve GCM doğrulaması tarayıcıda yapılır.
 * Ölüm belgesi onaylandıysa parça ve talep gerekmez: sunucu kasa anahtarının kopyasını çözer ve yetkili mirasçıya verir.
 */
import { randomUUID } from 'node:crypto';
import { Router } from 'express';
import { activeHeirs, currentTrustees, lockOwnerVaults, pauseCounter } from '@dm/background';
import {
  AuditEvent,
  AuditResult,
  EmailTemplate,
  ErrorCode,
  MAX_CERT_BYTES,
  OPEN_PROCESS_STATES,
  ProcessTrigger,
  Role,
  formatDateTr,
  isPastOrTodayDate,
  isValidBarcode,
  isValidFullName,
  isValidPhone,
  normalizeFullName,
  vaultShortId,
  type ClaimDto,
  type ClaimPackage,
  type ClaimState,
  type HeirPackage,
  type PortalCertificate,
  type PortalOverview,
  type Queryable,
} from '@dm/shared';
import type { AppDeps } from '../context.js';
import { ApiError, wrap } from '../errors.js';
import { b64, fromB64, isUniqueViolation, withTx } from '../db.js';
import { getAuth, requireRole } from '../auth/session.js';
import { validShareCount } from '../claims.js';
import { encryptDocument, isPdf, sha256 } from '../docCrypto.js';

interface ClaimRow {
  id: string;
  vault_id: string;
  heir_id: string;
  process_id: string;
  key_version: number;
  k: number;
  state: ClaimState;
  created_at: Date;
  public_key: Buffer;
  wrapped_private_key: Buffer;
  first_viewed_at: Date | null;
}

async function claimDto(db: Queryable, c: ClaimRow): Promise<ClaimDto> {
  return {
    id: c.id,
    vaultId: c.vault_id,
    shortId: vaultShortId(c.vault_id),
    state: c.state,
    count: await validShareCount(db, c.id),
    k: c.k,
    keyVersion: c.key_version,
    createdAt: new Date(c.created_at).toISOString(),
  };
}

/** Bu e-postayla bu kasa sahibi için yapılmış son başvuru (hangi kasadan yapıldığı önemsizdir) */
async function latestCertificate(db: Queryable, ownerId: string, email: string): Promise<PortalCertificate | null> {
  const { rows } = await db.query<{ id: string; state: PortalCertificate['state']; created_at: Date; decided_at: Date | null; reject_reason: string | null }>(
    `SELECT d.id, d.state, d.created_at, d.decided_at, d.reject_reason FROM death_certificates d JOIN heirs h ON h.id = d.heir_id
     WHERE d.owner_id = $1 AND h.email = $2 ORDER BY d.created_at DESC LIMIT 1`,
    [ownerId, email],
  );
  if (!rows.length) return null;
  const d = rows[0];
  return {
    id: d.id,
    state: d.state,
    createdAt: new Date(d.created_at).toISOString(),
    decidedAt: d.decided_at ? new Date(d.decided_at).toISOString() : null,
    rejectReason: d.reject_reason,
  };
}

export function portalRouter(deps: AppDeps): Router {
  const r = Router();
  const { pool, clock, audit, sm } = deps;
  const portal = requireRole(pool, audit, Role.PORTAL);

  /** Ret kaydı (işlem dışından) + HTTP hatası */
  const deny = async (status: number, code: ErrorCode, event: AuditEvent, vaultId: string | null): Promise<never> => {
    await audit(pool, { event, actorRole: Role.PORTAL, vaultId, result: AuditResult.REDDEDILDI, reason: code });
    throw new ApiError(status, code);
  };

  r.get(
    '/portal/vaults',
    portal,
    wrap(async (req, res) => {
      const { email } = getAuth(req);
      const { rows: heirRows } = await pool.query<{
        heir_id: string;
        vault_id: string;
        vault_state: string;
        owner_id: string;
        owner_email: string;
        grant: string;
        release_ready: boolean;
        opened_by: PortalOverview['heir'][number]['openedBy'];
        pending: boolean;
      }>(
        `SELECT h.id AS heir_id, v.id AS vault_id, v.state AS vault_state, u.id AS owner_id, u.email AS owner_email, g.state AS grant,
           v.release_key IS NOT NULL AS release_ready,
           (SELECT p.trigger FROM liveness_processes p WHERE p.vault_id = v.id AND p.state = ANY($2::text[])) AS opened_by,
           EXISTS (SELECT 1 FROM death_certificates d WHERE d.owner_id = u.id AND d.state = 'INCELEMEDE') AS pending
         FROM heirs h JOIN vaults v ON v.id = h.vault_id JOIN users u ON u.id = v.owner_id JOIN grants g ON g.heir_id = h.id
         WHERE h.email = $1 ORDER BY v.created_at`,
        [email, OPEN_PROCESS_STATES],
      );
      const heir: PortalOverview['heir'] = [];
      for (const h of heirRows) {
        const { rows: cl } = await pool.query<ClaimRow>(
          `SELECT * FROM claims WHERE heir_id = $1 AND state <> 'IPTAL' ORDER BY created_at DESC LIMIT 1`,
          [h.heir_id],
        );
        heir.push({
          vaultId: h.vault_id,
          shortId: vaultShortId(h.vault_id),
          ownerEmail: h.owner_email,
          vaultState: h.vault_state as PortalOverview['heir'][number]['vaultState'],
          grant: h.grant as PortalOverview['heir'][number]['grant'],
          openedBy: h.opened_by,
          releaseReady: h.release_ready,
          certificate: await latestCertificate(pool, h.owner_id, email),
          certificatePending: h.grant === 'AKTIF' && h.pending,
          // Kişi bilgileri yalnız parça toplanan kasada ve yetkili mirasçıya gösterilir; belgeyle açılan kasada güvenilir kişi gerekmez
          trustees:
            h.vault_state === 'TALEBE_ACIK' && h.grant === 'AKTIF' && (h.opened_by === ProcessTrigger.DOGAL_DONGU || cl.length)
              ? await currentTrustees(pool, h.vault_id)
              : [],
          claim: cl.length ? { id: cl[0].id, state: cl[0].state, count: await validShareCount(pool, cl[0].id), k: cl[0].k } : null,
        });
      }
      // Güvenilir kişi: parçası olan kasaların açık talepleri (Şekil 3.6)
      const { rows: tRows } = await pool.query<ClaimRow & { owner_email: string; indices: number[] }>(
        `SELECT c.*, u.email AS owner_email,
           array_agg(s.idx ORDER BY s.idx) AS indices
         FROM claims c
         JOIN vaults v ON v.id = c.vault_id
         JOIN users u ON u.id = v.owner_id
         JOIN shares s ON s.vault_id = c.vault_id AND s.key_version = c.key_version AND s.state <> 'GECERSIZ'
         JOIN trustees t ON t.id = s.trustee_id AND t.email = $1
         WHERE c.state IN ('PARCA_BEKLIYOR', 'ERISIME_HAZIR')
         GROUP BY c.id, u.email ORDER BY c.created_at`,
        [email],
      );
      const trustee: PortalOverview['trustee'] = [];
      for (const c of tRows) {
        const { rows: sub } = await pool.query<{ idx: number }>(`SELECT idx FROM share_submissions WHERE claim_id = $1 ORDER BY idx`, [c.id]);
        trustee.push({
          claimId: c.id,
          vaultId: c.vault_id,
          shortId: vaultShortId(c.vault_id),
          ownerEmail: c.owner_email,
          keyVersion: c.key_version,
          k: c.k,
          count: await validShareCount(pool, c.id),
          state: c.state,
          indices: c.indices,
          submittedIndices: sub.map((s) => s.idx),
          publicKey: b64(c.public_key),
        });
      }
      res.json({ heir, trustee } satisfies PortalOverview);
    }),
  );

  // UC-13: ölüm belgesi sun. Başvuru kasa değil sahip hakkındadır: sayacı durur ve sahibe hemen bildirim gider.
  r.post(
    '/portal/vaults/:id/death-certificate',
    portal,
    wrap(async (req, res) => {
      const { email } = getAuth(req);
      const vaultId = req.params.id;
      const event = AuditEvent.BELGE_BASVURUSU_RED;
      const barcode = String(req.body.barcode ?? '').trim();
      const deathDate = String(req.body.deathDate ?? '');
      const applicantName = normalizeFullName(String(req.body.applicantName ?? ''));
      const applicantPhone = String(req.body.applicantPhone ?? '').trim();
      const { rows: hv } = await pool.query<{ grant: string }>(
        `SELECT g.state AS grant FROM heirs h JOIN grants g ON g.heir_id = h.id WHERE h.vault_id = $1 AND h.email = $2`,
        [vaultId, email],
      );
      if (!hv.length || hv[0].grant !== 'AKTIF') await deny(403, ErrorCode.YETKI_YOK, event, hv.length ? vaultId : null);
      if (!isValidBarcode(barcode)) throw new ApiError(422, ErrorCode.DOGRULAMA_HATASI, 'Barkod numarası 6–40 harf, rakam veya tireden oluşmalıdır.');
      if (!isPastOrTodayDate(deathDate, clock.now())) throw new ApiError(422, ErrorCode.DOGRULAMA_HATASI, 'Ölüm tarihi geçerli olmalı ve gelecekte olmamalıdır.');
      if (!isValidFullName(applicantName)) throw new ApiError(422, ErrorCode.DOGRULAMA_HATASI, 'Adınızı ve soyadınızı harflerle yazın.');
      if (!isValidPhone(applicantPhone)) throw new ApiError(422, ErrorCode.DOGRULAMA_HATASI, 'Geçerli bir telefon numarası girin.');
      const doc = fromB64(String(req.body.document));
      if (doc.length > MAX_CERT_BYTES) throw new ApiError(413, ErrorCode.BELGE_BOYUT_ASIMI);
      if (!deps.config.acceptAnyCertFile && !isPdf(doc)) throw new ApiError(422, ErrorCode.BELGE_GECERSIZ);

      const id = randomUUID();
      const enc = encryptDocument(deps.config.docEncKey, id, doc);
      try {
        await withTx(pool, async (c) => {
          const { rows: o } = await c.query<{ id: string; email: string }>(`SELECT u.id, u.email FROM vaults v JOIN users u ON u.id = v.owner_id WHERE v.id = $1`, [vaultId]);
          const owner = o[0];
          await lockOwnerVaults(c, owner.id);
          // Yetki kilit altında yeniden okunur; bu arada geri alınmış veya mirasçı silinmiş olabilir
          const { rows: h } = await c.query<{ heir_id: string }>(
            `SELECT h.id AS heir_id FROM heirs h JOIN grants g ON g.heir_id = h.id WHERE h.vault_id = $1 AND h.email = $2 AND g.state = 'AKTIF'`,
            [vaultId, email],
          );
          if (!h.length) throw new ApiError(403, ErrorCode.YETKI_YOK);
          const { rowCount: approved } = await c.query(`SELECT 1 FROM death_certificates WHERE owner_id = $1 AND state = 'ONAYLANDI'`, [owner.id]);
          if (approved) throw new ApiError(409, ErrorCode.BELGE_SURECI_KAPALI);
          const now = clock.now();
          await pauseCounter({ audit }, c, owner.id, now);
          await c.query(
            `INSERT INTO death_certificates (id, owner_id, vault_id, heir_id, barcode, death_date, doc_enc, doc_sha256, state, created_at, applicant_name, applicant_phone)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'INCELEMEDE', $9, $10, $11)`,
            [id, owner.id, vaultId, h[0].heir_id, barcode, deathDate, enc, sha256(doc), now, applicantName, applicantPhone],
          );
          await deps.enqueueEmail(c, EmailTemplate.BELGE_BASVURUSU_SAHIP, owner.email, {});
          await audit(c, { event: AuditEvent.BELGE_BASVURUSU, actorRole: Role.PORTAL, vaultId, result: AuditResult.BASARILI });
        });
      } catch (err) {
        if (isUniqueViolation(err)) return void (await deny(409, ErrorCode.BASVURU_MEVCUT, event, vaultId));
        if (err instanceof ApiError) return void (await deny(err.status, err.code, event, vaultId));
        throw err;
      }
      res.status(201).json({ ok: true });
    }),
  );

  // 1. yol: ölüm belgesi onaylandı → yetkili mirasçıya kasa anahtarı ve şifreli içerik. Anahtar kopyası sunucuda yalnız
  // burada çözülür; koşullar sağlanmadan bu satıra ulaşılmaz. İçerik mirasçının tarayıcısında çözülür.
  r.get(
    '/portal/vaults/:id/heir-package',
    portal,
    wrap(async (req, res) => {
      const { email } = getAuth(req);
      const vaultId = req.params.id;
      const event = AuditEvent.GORUNTULEME;
      const { rows } = await pool.query<{ grant: string; state: string; key_version: number; name_enc: Buffer; release_key: Buffer | null; owner_email: string }>(
        `SELECT g.state AS grant, v.state, v.key_version, v.name_enc, v.release_key, u.email AS owner_email
         FROM heirs h JOIN grants g ON g.heir_id = h.id JOIN vaults v ON v.id = h.vault_id JOIN users u ON u.id = v.owner_id
         WHERE h.vault_id = $1 AND h.email = $2`,
        [vaultId, email],
      );
      const h = rows[0];
      if (!h || h.grant !== 'AKTIF') return void (await deny(403, ErrorCode.YETKI_YOK, event, h ? vaultId : null));
      const { rows: p } = await pool.query<{ id: string }>(`SELECT id FROM liveness_processes WHERE vault_id = $1 AND state = 'BELGEYLE_ACILDI'`, [vaultId]);
      if (h.state !== 'TALEBE_ACIK' || !p.length) return void (await deny(403, ErrorCode.ERISIM_KOSULLARI, event, vaultId));
      if (!h.release_key) return void (await deny(409, ErrorCode.ACILIS_ANAHTARI_YOK, event, vaultId));
      const vaultKey = await deps.releaseKeys.open(h.release_key);
      const { rows: assets } = await pool.query<{ id: string; iv: Buffer; blob: Buffer }>(`SELECT id, iv, blob FROM assets WHERE vault_id = $1 ORDER BY created_at`, [vaultId]);
      await withTx(pool, async (c) => {
        await audit(c, { event, actorRole: Role.PORTAL, vaultId, result: AuditResult.BASARILI });
        const first = await c.query(`UPDATE liveness_processes SET first_viewed_at = $2 WHERE id = $1 AND first_viewed_at IS NULL`, [p[0].id, clock.now()]);
        if (first.rowCount) {
          await deps.enqueueEmail(c, EmailTemplate.ILK_GORUNTULEME, h.owner_email, { vaultShortId: vaultShortId(vaultId), at: formatDateTr(clock.now()) });
        }
      });
      res.json({
        vaultId,
        shortId: vaultShortId(vaultId),
        keyVersion: h.key_version,
        vaultKey,
        nameEnc: b64(h.name_enc),
        assets: assets.map((a) => ({ id: a.id, iv: b64(a.iv), blob: b64(a.blob) })),
      } satisfies HeirPackage);
    }),
  );

  // UC-09: miras erişim talebi (FR-4.7.2–4.7.7, BR-11). Süre dolunca asıl yoldur. Belgeyle açılan kasada yalnız
  // doğrudan açılamayan eski kasa için kullanılır; güvenilir kişiler ancak o zaman çağrılır.
  r.post(
    '/claims',
    portal,
    wrap(async (req, res) => {
      const { email } = getAuth(req);
      const vaultId = String(req.body.vaultId);
      const { rows: hv } = await pool.query<{ heir_id: string; grant: string; state: string }>(
        `SELECT h.id AS heir_id, g.state AS grant, v.state FROM heirs h JOIN grants g ON g.heir_id = h.id
         JOIN vaults v ON v.id = h.vault_id WHERE h.vault_id = $1 AND h.email = $2`,
        [vaultId, email],
      );
      // FR-4.7.3 / FR-4.7.4: yetkisiz mirasçıya 403, bildirim gönderilmez, olay kaydedilir
      if (!hv.length || hv[0].grant !== 'AKTIF') await deny(403, ErrorCode.YETKI_YOK, AuditEvent.TALEP_RED, hv.length ? vaultId : null);
      if (hv[0].state !== 'TALEBE_ACIK') await deny(409, ErrorCode.MIRAS_SURECI_KAPALI, AuditEvent.TALEP_RED, vaultId);

      const result = await withTx(pool, async (c) => {
        const { rows: v } = await c.query<{ state: string; key_version: number; k: number; release_ready: boolean; owner_email: string }>(
          `SELECT v.state, v.key_version, v.k, v.release_key IS NOT NULL AS release_ready, u.email AS owner_email FROM vaults v JOIN users u ON u.id = v.owner_id
           WHERE v.id = $1 FOR UPDATE OF v`,
          [vaultId],
        );
        if (v[0].state !== 'TALEBE_ACIK') throw new ApiError(409, ErrorCode.MIRAS_SURECI_KAPALI);
        const { rows: p } = await c.query<{ id: string; state: string }>(
          `SELECT id, state FROM liveness_processes WHERE vault_id = $1 AND state = ANY($2::text[])`,
          [vaultId, OPEN_PROCESS_STATES],
        );
        if (!p.length) throw new ApiError(409, ErrorCode.MIRAS_SURECI_KAPALI);
        if (p[0].state === 'BELGEYLE_ACILDI' && v[0].release_ready) throw new ApiError(409, ErrorCode.DOGRUDAN_ACILIR);
        // Belgeyle açılan TASLAK kasada parçalar hiç dağıtılmamış veya eksik teslim edilmiş olabilir
        const { rows: d } = await c.query<{ n: number }>(
          `SELECT count(*)::int AS n FROM shares WHERE vault_id = $1 AND key_version = $2 AND state = 'DAGITILDI'`,
          [vaultId, v[0].key_version],
        );
        if (!v[0].k || d[0].n < v[0].k) throw new ApiError(409, ErrorCode.YEDEK_YOL_YOK);
        // UC-09 A3 / FR-4.7.7: bu süreçte açık talep varsa ikinci talep oluşmaz
        const { rows: open } = await c.query<ClaimRow>(
          `SELECT * FROM claims WHERE process_id = $1 AND heir_id = $2 AND state IN ('PARCA_BEKLIYOR', 'ERISIME_HAZIR')`,
          [p[0].id, hv[0].heir_id],
        );
        if (open.length) return { status: 200, claim: open[0] };
        const now = clock.now();
        const { rows: created } = await c.query<ClaimRow>(
          `INSERT INTO claims (vault_id, heir_id, process_id, key_version, k, public_key, wrapped_private_key, state, created_at, updated_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, 'PARCA_BEKLIYOR', $8, $8) RETURNING *`,
          [vaultId, hv[0].heir_id, p[0].id, v[0].key_version, v[0].k, fromB64(req.body.publicKey), fromB64(req.body.wrappedPrivateKey), now],
        );
        const sid = vaultShortId(vaultId);
        await deps.enqueueEmail(c, EmailTemplate.TALEP_OLUSTURULDU_SAHIP, v[0].owner_email, { vaultShortId: sid });
        const { rows: trustees } = await c.query<{ email: string }>(
          `SELECT DISTINCT t.email FROM shares s JOIN trustees t ON t.id = s.trustee_id
           WHERE s.vault_id = $1 AND s.key_version = $2 AND s.state <> 'GECERSIZ'`,
          [vaultId, v[0].key_version],
        );
        for (const t of trustees) {
          await deps.enqueueEmail(c, EmailTemplate.TALEP_OLUSTURULDU_GUVENILIR, t.email, { ownerEmail: v[0].owner_email, vaultShortId: sid });
        }
        await audit(c, { event: AuditEvent.TALEP_OLUSTURMA, actorRole: Role.PORTAL, vaultId, result: AuditResult.BASARILI });
        return { status: 201, claim: created[0] };
      });
      res.status(result.status).json(await claimDto(pool, result.claim));
    }),
  );

  /**
   * İlk talep hazır olunca bütün AKTİF yetkili mirasçılara "kasa açıldı" (süreç başına bir kez). Sonradan hazır olan
   * talepte yalnız talep sahibi haberdar edilir. Çağıran kasa satırını kilitlemiştir.
   */
  async function notifyAccess(c: Queryable, cl: ClaimRow & { heir_email: string }) {
    const sid = vaultShortId(cl.vault_id);
    const first = await c.query(`UPDATE liveness_processes SET access_notified_at = $2 WHERE id = $1 AND access_notified_at IS NULL`, [cl.process_id, clock.now()]);
    if (!first.rowCount) {
      await deps.enqueueEmail(c, EmailTemplate.ERISIME_HAZIR, cl.heir_email, { vaultShortId: sid });
      return;
    }
    const { rows: open } = await c.query<{ email: string }>(
      `SELECT h.email FROM claims c JOIN heirs h ON h.id = c.heir_id WHERE c.process_id = $1 AND c.state = 'PARCA_BEKLIYOR'`,
      [cl.process_id],
    );
    const waiting = new Set(open.map((o) => o.email));
    for (const { email } of await activeHeirs(c, cl.vault_id)) {
      const claim = email === cl.heir_email ? 'HAZIR' : waiting.has(email) ? 'BEKLIYOR' : 'YOK';
      await deps.enqueueEmail(c, EmailTemplate.KASA_ACILDI, email, { vaultShortId: sid, claim });
    }
  }

  /** Talebi görme yetkisi: talep sahibi mirasçı veya o kasada güncel parçası olan güvenilir kişi */
  async function loadClaimFor(db: Queryable, claimId: string, email: string, lock = false) {
    const { rows } = await db.query<ClaimRow & { heir_email: string }>(
      `SELECT c.*, h.email AS heir_email FROM claims c JOIN heirs h ON h.id = c.heir_id WHERE c.id = $1 ${lock ? 'FOR UPDATE OF c' : ''}`,
      [claimId],
    );
    if (!rows.length) return null;
    return rows[0];
  }

  r.get(
    '/claims/:id',
    portal,
    wrap(async (req, res) => {
      const { email } = getAuth(req);
      const c = await loadClaimFor(pool, req.params.id, email);
      if (!c) return void (await deny(403, ErrorCode.YETKI_YOK, AuditEvent.YETKISIZ_ERISIM, null));
      if (c.heir_email !== email) {
        const { rows } = await pool.query(
          `SELECT 1 FROM shares s JOIN trustees t ON t.id = s.trustee_id
           WHERE s.vault_id = $1 AND s.key_version = $2 AND t.email = $3 LIMIT 1`,
          [c.vault_id, c.key_version, email],
        );
        if (!rows.length) await deny(403, ErrorCode.YETKI_YOK, AuditEvent.YETKISIZ_ERISIM, c.vault_id);
      }
      res.json(await claimDto(pool, c));
    }),
  );

  // UC-11: anahtar parçası sun (FR-4.8.2–4.8.10, BR-04)
  r.post(
    '/claims/:id/submissions',
    portal,
    wrap(async (req, res) => {
      const { email } = getAuth(req);
      const { index, keyVersion, commitment, encryptedShare } = req.body as {
        index: number;
        keyVersion: number;
        commitment: string;
        encryptedShare: string;
      };
      let rejectVault: string | null = null;
      try {
        const claim = await withTx(pool, async (c) => {
          // Kilit sırası kasa → süreç → talep; sahibin onayıyla aynı sıradadır
          const peek = await loadClaimFor(c, req.params.id, email);
          if (!peek) throw new ApiError(403, ErrorCode.YETKI_YOK);
          rejectVault = peek.vault_id;
          const { rows: v } = await c.query<{ state: string; key_version: number }>(`SELECT state, key_version FROM vaults WHERE id = $1 FOR UPDATE`, [
            peek.vault_id,
          ]);
          const cl = await loadClaimFor(c, req.params.id, email, true);
          if (!cl) throw new ApiError(403, ErrorCode.YETKI_YOK);
          // FR-4.8.7: yalnız PARÇA BEKLİYOR talebe
          if (cl.state !== 'PARCA_BEKLIYOR') throw new ApiError(409, ErrorCode.TALEP_ACIK_DEGIL);
          // FR-4.8.4: indeks sunan kişiye ve talebin sürümüne atanmış olmalı
          const { rows: s } = await c.query<{ trustee_id: string; commitment: string; state: string; email: string }>(
            `SELECT s.trustee_id, s.commitment, s.state, t.email FROM shares s JOIN trustees t ON t.id = s.trustee_id
             WHERE s.vault_id = $1 AND s.key_version = $2 AND s.idx = $3`,
            [cl.vault_id, cl.key_version, index],
          );
          if (!s.length || s[0].email !== email) throw new ApiError(403, ErrorCode.PARCA_ATANMAMIS);
          // FR-4.8.2: güncel olmayan sürüm reddedilir
          if (keyVersion !== cl.key_version || keyVersion !== v[0].key_version || s[0].state === 'GECERSIZ') {
            throw new ApiError(409, ErrorCode.PARCA_ESKI_SURUM);
          }
          // FR-4.8.5: taahhüt özeti kayıtlı özetle eşleşmeli
          if (s[0].commitment !== commitment) throw new ApiError(422, ErrorCode.PARCA_DOGRULANAMADI);
          // FR-4.8.6 / Dİ-6.1.2: aynı talepte aynı indeksin ikinci sunumu kaydedilmez
          const { rows: dup } = await c.query(`SELECT 1 FROM share_submissions WHERE claim_id = $1 AND idx = $2`, [cl.id, index]);
          if (dup.length) throw new ApiError(409, ErrorCode.PARCA_TEKRAR);
          try {
            await c.query('SAVEPOINT sub');
            await c.query(
              `INSERT INTO share_submissions (claim_id, idx, trustee_id, commitment, encrypted_share, created_at)
               VALUES ($1, $2, $3, $4, $5, $6)`,
              [cl.id, index, s[0].trustee_id, commitment, fromB64(encryptedShare), clock.now()],
            );
          } catch (err) {
            if (isUniqueViolation(err)) {
              await c.query('ROLLBACK TO SAVEPOINT sub');
              throw new ApiError(409, ErrorCode.PARCA_TEKRAR);
            }
            throw err;
          }
          await audit(c, { event: AuditEvent.PARCA_SUNUMU_KABUL, actorRole: Role.PORTAL, vaultId: cl.vault_id, result: AuditResult.BASARILI });
          // FR-4.8.9: sayı K'ya ulaşınca, kasa TALEBE AÇIK ve yetki AKTİF ise ERİŞİME HAZIR (A6: aksi halde PARÇA BEKLİYOR kalır)
          const count = await validShareCount(c, cl.id);
          const { rows: g } = await c.query<{ state: string }>(`SELECT state FROM grants WHERE heir_id = $1`, [cl.heir_id]);
          if (count >= cl.k && v[0].state === 'TALEBE_ACIK' && g[0]?.state === 'AKTIF') {
            await sm.transition(c, 'claim', cl.id, 'ERISIME_HAZIR');
            await notifyAccess(c, cl);
            await audit(c, { event: AuditEvent.TALEP_ERISIME_HAZIR, actorRole: 'SISTEM', vaultId: cl.vault_id, result: AuditResult.BASARILI });
            cl.state = 'ERISIME_HAZIR';
          }
          return cl;
        });
        res.status(201).json(await claimDto(pool, claim));
      } catch (err) {
        if (err instanceof ApiError) {
          await audit(pool, {
            event: AuditEvent.PARCA_SUNUMU_RED,
            actorRole: Role.PORTAL,
            vaultId: rejectVault,
            result: AuditResult.REDDEDILDI,
            reason: err.code,
          });
        }
        throw err;
      }
    }),
  );

  // UC-10: şifreli kasa paketi. BR-07 (a)–(e) sağlanmadıkça gönderilmez (FR-4.9.1–4.9.2).
  r.get(
    '/claims/:id/package',
    portal,
    wrap(async (req, res) => {
      const { email } = getAuth(req);
      const cl = await loadClaimFor(pool, req.params.id, email);
      // (e) talep sahibi mirasçı olmalı (FR-4.9.2)
      if (!cl || cl.heir_email !== email) return void (await deny(403, ErrorCode.YETKI_YOK, AuditEvent.YETKISIZ_ERISIM, cl?.vault_id ?? null));
      if (cl.state === 'IPTAL') await deny(403, ErrorCode.TALEP_IPTAL, AuditEvent.GORUNTULEME, cl.vault_id);
      const { rows: v } = await pool.query<{ state: string; key_version: number; name_enc: Buffer; owner_email: string }>(
        `SELECT v.state, v.key_version, v.name_enc, u.email AS owner_email FROM vaults v JOIN users u ON u.id = v.owner_id WHERE v.id = $1`,
        [cl.vault_id],
      );
      const { rows: g } = await pool.query<{ state: string }>(`SELECT state FROM grants WHERE heir_id = $1`, [cl.heir_id]);
      const count = await validShareCount(pool, cl.id);
      const ok =
        v[0].state === 'TALEBE_ACIK' && // (a)
        g[0]?.state === 'AKTIF' && // (b)
        cl.state === 'ERISIME_HAZIR' && // (c)
        cl.key_version === v[0].key_version &&
        count >= cl.k; // (d)
      if (!ok) {
        await audit(pool, { event: AuditEvent.GORUNTULEME, actorRole: Role.PORTAL, vaultId: cl.vault_id, result: AuditResult.REDDEDILDI, reason: ErrorCode.ERISIM_KOSULLARI });
        throw new ApiError(403, ErrorCode.ERISIM_KOSULLARI, `Erişim koşulları sağlanmadı: ${count} / ${cl.k} parça.`);
      }
      const { rows: subs } = await pool.query<{ idx: number; commitment: string; encrypted_share: Buffer }>(
        `SELECT idx, commitment, encrypted_share FROM share_submissions WHERE claim_id = $1 AND valid ORDER BY idx`,
        [cl.id],
      );
      const { rows: assets } = await pool.query<{ id: string; iv: Buffer; blob: Buffer }>(
        `SELECT id, iv, blob FROM assets WHERE vault_id = $1 ORDER BY created_at`,
        [cl.vault_id],
      );
      await withTx(pool, async (c) => {
        await audit(c, { event: AuditEvent.GORUNTULEME, actorRole: Role.PORTAL, vaultId: cl.vault_id, result: AuditResult.BASARILI });
        // İlk görüntülemede sahibe e-posta
        const first = await c.query(
          `UPDATE claims SET first_viewed_at = $2 WHERE id = $1 AND first_viewed_at IS NULL RETURNING id`,
          [cl.id, clock.now()],
        );
        if (first.rowCount) {
          await deps.enqueueEmail(c, EmailTemplate.ILK_GORUNTULEME, v[0].owner_email, {
            vaultShortId: vaultShortId(cl.vault_id),
            at: formatDateTr(clock.now()),
          });
        }
      });
      const pkg: ClaimPackage = {
        claimId: cl.id,
        vaultId: cl.vault_id,
        shortId: vaultShortId(cl.vault_id),
        keyVersion: cl.key_version,
        k: cl.k,
        wrappedPrivateKey: b64(cl.wrapped_private_key),
        nameEnc: b64(v[0].name_enc),
        submissions: subs.map((s) => ({ index: s.idx, commitment: s.commitment, encryptedShare: b64(s.encrypted_share) })),
        assets: assets.map((a) => ({ id: a.id, iv: b64(a.iv), blob: b64(a.blob) })),
      };
      res.json(pkg);
    }),
  );

  // UC-10 A3 / FR-4.9.4, FR-4.9.6: tarayıcıda taahhüdü tutmayan parçalar dışlanır; sayı K'nın altına düşerse PARÇA BEKLİYOR
  r.post(
    '/claims/:id/excluded',
    portal,
    wrap(async (req, res) => {
      const { email } = getAuth(req);
      const indices = (req.body.indices as number[]).map(Number);
      const claim = await withTx(pool, async (c) => {
        const cl = await loadClaimFor(c, req.params.id, email, true);
        if (!cl || cl.heir_email !== email) throw new ApiError(403, ErrorCode.YETKI_YOK);
        if (cl.state === 'IPTAL') throw new ApiError(409, ErrorCode.TALEP_ACIK_DEGIL);
        const upd = await c.query(`UPDATE share_submissions SET valid = false WHERE claim_id = $1 AND idx = ANY($2::int[]) AND valid`, [cl.id, indices]);
        for (let i = 0; i < (upd.rowCount ?? 0); i++) {
          await audit(c, { event: AuditEvent.PARCA_DISLANDI, actorRole: Role.PORTAL, vaultId: cl.vault_id, result: AuditResult.REDDEDILDI, reason: ErrorCode.PARCA_DOGRULANAMADI });
        }
        const count = await validShareCount(c, cl.id);
        if (cl.state === 'ERISIME_HAZIR' && count < cl.k) {
          await sm.transition(c, 'claim', cl.id, 'PARCA_BEKLIYOR');
          cl.state = 'PARCA_BEKLIYOR';
        }
        return cl;
      });
      res.json(await claimDto(pool, claim));
    }),
  );

  return r;
}
