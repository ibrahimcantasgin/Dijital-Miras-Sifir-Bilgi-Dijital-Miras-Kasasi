/**
 * Yönetici: ölüm belgesi başvuruları (UC-14). Yönetici yalnız başvuruyu, belgeyi ve sahibin kimlik bilgisini görür;
 * kasa içeriğine, parçalara ve talep paketine erişemez. Barkod e-Devlet'te yönetici tarafından elle doğrulanır.
 */
import { Router } from 'express';
import { addDays, openVault } from '@dm/background';
import {
  AuditEvent,
  AuditResult,
  CERT_RETENTION_DAYS,
  EmailTemplate,
  ErrorCode,
  ProcessTrigger,
  Role,
  vaultShortId,
  type AdminCertificateDetail,
  type AdminCertificateItem,
  type CertificateDecisionRequest,
  type CertificateState,
  type Queryable,
  type VaultState,
} from '@dm/shared';
import type { AppDeps } from '../context.js';
import { ApiError, wrap } from '../errors.js';
import { withTx } from '../db.js';
import { getAuth, requireRole } from '../auth/session.js';
import { decryptDocument } from '../docCrypto.js';

interface Row {
  id: string;
  vault_id: string;
  state: CertificateState;
  created_at: Date;
  decided_at: Date | null;
  owner_email: string;
}
interface DetailRow extends Row {
  vault_state: VaultState;
  full_name: string | null;
  birth_date: string | null;
  heir_email: string | null;
  barcode: string;
  death_date: string;
  doc_sha256: string;
  available: boolean;
  reject_reason: string | null;
}

const item = (r: Row): AdminCertificateItem => ({
  id: r.id,
  vaultShortId: vaultShortId(r.vault_id),
  ownerEmail: r.owner_email,
  state: r.state,
  createdAt: new Date(r.created_at).toISOString(),
  decidedAt: r.decided_at ? new Date(r.decided_at).toISOString() : null,
});

async function detail(db: Queryable, id: string): Promise<AdminCertificateDetail> {
  // Tarihler metin okunur; Date dönüşümü saat dilimiyle günü kaydırabilir
  const { rows } = await db.query<DetailRow>(
    `SELECT d.id, d.vault_id, d.state, d.created_at, d.decided_at, u.email AS owner_email, v.state AS vault_state, u.full_name,
       u.birth_date::text AS birth_date, h.email AS heir_email, d.barcode, d.death_date::text AS death_date, d.doc_sha256,
       d.doc_enc IS NOT NULL AS available, d.reject_reason
     FROM death_certificates d JOIN vaults v ON v.id = d.vault_id JOIN users u ON u.id = v.owner_id
     LEFT JOIN heirs h ON h.id = d.heir_id WHERE d.id = $1`,
    [id],
  );
  if (!rows.length) throw new ApiError(404, ErrorCode.BULUNAMADI);
  const r = rows[0];
  return {
    ...item(r),
    vaultState: r.vault_state,
    ownerFullName: r.full_name,
    ownerBirthDate: r.birth_date,
    heirEmail: r.heir_email,
    barcode: r.barcode,
    deathDate: r.death_date,
    docSha256: r.doc_sha256,
    documentAvailable: r.available,
    rejectReason: r.reject_reason,
  };
}

export function adminCertificatesRouter(deps: AppDeps): Router {
  const r = Router();
  const { pool, clock, audit, sm } = deps;
  const admin = requireRole(pool, audit, Role.YONETICI);

  r.get(
    '/admin/death-certificates',
    admin,
    wrap(async (_req, res) => {
      const { rows } = await pool.query<Row>(
        `SELECT d.id, d.vault_id, d.state, d.created_at, d.decided_at, u.email AS owner_email
         FROM death_certificates d JOIN vaults v ON v.id = d.vault_id JOIN users u ON u.id = v.owner_id
         ORDER BY (d.state = 'INCELEMEDE') DESC, d.created_at DESC LIMIT 200`,
      );
      res.json(rows.map(item));
    }),
  );

  r.get(
    '/admin/death-certificates/:id',
    admin,
    wrap(async (req, res) => {
      res.json(await detail(pool, req.params.id));
    }),
  );

  r.get(
    '/admin/death-certificates/:id/document',
    admin,
    wrap(async (req, res) => {
      const { rows } = await pool.query<{ vault_id: string; doc_enc: Buffer | null }>(`SELECT vault_id, doc_enc FROM death_certificates WHERE id = $1`, [
        req.params.id,
      ]);
      if (!rows.length) throw new ApiError(404, ErrorCode.BULUNAMADI);
      if (!rows[0].doc_enc) throw new ApiError(404, ErrorCode.BULUNAMADI, 'Belgenin saklama süresi doldu ve içeriği silindi.');
      const pdf = decryptDocument(deps.config.docEncKey, req.params.id, rows[0].doc_enc);
      // Kayıt yazılamazsa belge de gönderilmez
      await audit(pool, {
        event: AuditEvent.BELGE_GORUNTULEME,
        actorRole: Role.YONETICI,
        actorId: getAuth(req).userId,
        vaultId: rows[0].vault_id,
        result: AuditResult.BASARILI,
      });
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `attachment; filename="olum-belgesi-${vaultShortId(req.params.id)}.pdf"`);
      res.end(pdf);
    }),
  );

  r.post(
    '/admin/death-certificates/:id/decision',
    admin,
    wrap(async (req, res) => {
      const adminId = getAuth(req).userId;
      const body = req.body as CertificateDecisionRequest;
      const approve = body.decision === 'ONAYLA';
      const reason = (body.reason ?? '').trim();
      if (approve && !(body.barcodeVerified === true && body.identityMatched === true)) throw new ApiError(422, ErrorCode.ONAY_KUTULARI_GEREKLI);
      if (!approve && !reason) throw new ApiError(422, ErrorCode.RET_NEDENI_GEREKLI);

      await withTx(pool, async (c) => {
        const { rows: ref } = await c.query<{ vault_id: string }>(`SELECT vault_id FROM death_certificates WHERE id = $1`, [req.params.id]);
        if (!ref.length) throw new ApiError(404, ErrorCode.BULUNAMADI);
        const vaultId = ref[0].vault_id;
        // Önce kasa kilidi: sahip onayı ve 30. gün taraması ile aynı sıra; yalnız biri uygulanır
        const { rows: v } = await c.query<{ owner_email: string }>(
          `SELECT u.email AS owner_email FROM vaults v JOIN users u ON u.id = v.owner_id WHERE v.id = $1 FOR UPDATE OF v`,
          [vaultId],
        );
        const now = clock.now();
        // Karar bilgisi durumdan önce yazılır: REDDEDILDI satırında neden zorunludur. Geçiş izinsizse işlem geri alınır.
        await c.query(`UPDATE death_certificates SET decided_by = $2, decided_at = $3, purge_at = $4, reject_reason = $5 WHERE id = $1`, [
          req.params.id,
          adminId,
          now,
          addDays(now, CERT_RETENTION_DAYS),
          approve ? null : reason,
        ]);
        await sm.transition(c, 'certificate', req.params.id, approve ? 'ONAYLANDI' : 'REDDEDILDI');
        const { rows: h } = await c.query<{ email: string; grant: string }>(
          `SELECT h.email, g.state AS grant FROM death_certificates d JOIN heirs h ON h.id = d.heir_id JOIN grants g ON g.heir_id = h.id WHERE d.id = $1`,
          [req.params.id],
        );
        if (approve) {
          // Yetki geri alınınca başvuru zaten iptal edilir; burada ikinci güvence
          if (h[0]?.grant !== 'AKTIF') throw new ApiError(409, ErrorCode.DURUM_UYGUN_DEGIL);
          const processId = await openVault(deps.scheduler, c, vaultId, ProcessTrigger.OLUM_BELGESI, { role: Role.YONETICI, id: adminId });
          await c.query(`UPDATE death_certificates SET process_id = $2 WHERE id = $1`, [req.params.id, processId]);
        } else if (h.length) {
          await deps.enqueueEmail(c, EmailTemplate.BELGE_REDDEDILDI, h[0].email, { ownerEmail: v[0].owner_email, vaultShortId: vaultShortId(vaultId), reason });
        }
        await audit(c, {
          event: approve ? AuditEvent.BELGE_ONAY : AuditEvent.BELGE_RET,
          actorRole: Role.YONETICI,
          actorId: adminId,
          vaultId,
          result: AuditResult.BASARILI,
        });
      });
      res.json(await detail(pool, req.params.id));
    }),
  );

  return r;
}
