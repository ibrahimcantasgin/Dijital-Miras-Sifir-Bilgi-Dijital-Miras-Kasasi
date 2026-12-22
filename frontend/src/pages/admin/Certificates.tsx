/**
 * Yönetici: ölüm belgesi başvuruları ve karar sayfası (UC-14). Barkod e-Devlet'in belge doğrulama sayfasında yönetici
 * tarafından elle denetlenir; uygulama e-Devlet'e istek göndermez, yalnız dış bağlantı verir.
 */
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Link, useParams } from 'react-router-dom';
import { formatDateTr, vaultShortId, type AdminCertificateDetail, type AdminCertificateItem } from '@dm/shared';
import { errorText, get, getBlob, post } from '../../api';
import { formatDateOnly } from '../../format';
import { Check, downloadBlob, Loading, Notice, PageHeader, StateBadge, TextArea, useConfirm, useTask } from '../../ui';

const EDEVLET_URL = 'https://www.turkiye.gov.tr/belge-dogrulama';

export function CertificatesPage() {
  const [items, setItems] = useState<AdminCertificateItem[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    get<AdminCertificateItem[]>('/admin/death-certificates').then(setItems, (e) => setErr(errorText(e)));
  }, []);
  return (
    <>
      <PageHeader title="Belge Başvuruları" subtitle="Mirasçıların sunduğu ölüm belgeleri. İncelenmeyi bekleyenler üstte." />
      <Notice kind="error">{err}</Notice>
      {!items && !err && <Loading />}
      {items?.length === 0 && <div className="empty">Henüz ölüm belgesi başvurusu yok.</div>}
      {items && items.length > 0 && (
        <section className="card card--tight" aria-label="Başvurular">
          <ul className="list">
            {items.map((i) => (
              <li className="list-row" key={i.id}>
                <div className="main">
                  <div className="title">{i.ownerEmail}</div>
                  <div className="sub">
                    Kasa {i.vaultShortId} · Başvuru {formatDateTr(i.createdAt)}
                  </div>
                </div>
                <div className="side">
                  <StateBadge state={i.state} />
                  <Link to={`/belge-basvurulari/${i.id}`}>{i.state === 'INCELEMEDE' ? 'İncele' : 'Aç'}</Link>
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}

export function CertificateDecisionPage() {
  const { id } = useParams<{ id: string }>();
  const [d, setD] = useState<AdminCertificateDetail | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [barcodeVerified, setBarcodeVerified] = useState(false);
  const [identityMatched, setIdentityMatched] = useState(false);
  const [reason, setReason] = useState('');
  const [reasonTouched, setReasonTouched] = useState(false);
  const [done, setDone] = useState<string | null>(null);
  const task = useTask();
  const { ask, dialog } = useConfirm();

  const load = useCallback(async () => {
    try {
      setD(await get<AdminCertificateDetail>(`/admin/death-certificates/${id}`));
      setErr(null);
    } catch (e) {
      setErr(errorText(e));
    }
  }, [id]);
  useEffect(() => {
    void load();
  }, [load]);

  if (err) return <Notice kind="error">{err}</Notice>;
  if (!d) return <Loading />;

  const openable = d.vaultState === 'HAZIR' || d.vaultState === 'ONAY_SURECINDE';
  const identityMissing = !d.ownerFullName || !d.ownerBirthDate;

  const download = () =>
    task.run(async () => {
      downloadBlob(`olum-belgesi-${vaultShortId(d.id)}.pdf`, await getBlob(`/admin/death-certificates/${d.id}/document`), 'application/pdf');
    });
  const decide = (body: object, ok: string) =>
    void task.run(async () => {
      try {
        setD(await post<AdminCertificateDetail>(`/admin/death-certificates/${d.id}/decision`, body));
        setDone(ok);
      } catch (e) {
        await load(); // başvuru bu arada iptal edilmiş olabilir
        throw e;
      }
    });
  const approve = () =>
    ask({
      title: 'Başvuruyu onayla',
      body: (
        <p>
          <strong>{d.ownerEmail}</strong> hesabının {d.vaultShortId} kasası hemen mirasçı talebine açılacak; 30 gün beklenmez. Mirasçılara ve güvenilir kişilere bildirim gider.
        </p>
      ),
      confirmText: 'Onayla ve kasayı aç',
      danger: true,
      action: () => decide({ decision: 'ONAYLA', barcodeVerified, identityMatched }, 'Başvuru onaylandı; kasa talebe açıldı.'),
    });
  const reject = (e: FormEvent) => {
    e.preventDefault();
    setReasonTouched(true);
    if (!reason.trim()) return;
    ask({
      title: 'Başvuruyu reddet',
      body: <p>Yazdığın neden mirasçıya e-postayla iletilecek. Kasanın durumu değişmez; mirasçı yeniden başvurabilir.</p>,
      confirmText: 'Reddet',
      danger: true,
      action: () => decide({ decision: 'REDDET', reason: reason.trim() }, 'Başvuru reddedildi; neden mirasçıya iletildi.'),
    });
  };

  return (
    <>
      <PageHeader
        back={
          <Link className="back" to="/belge-basvurulari">
            ← Belge başvuruları
          </Link>
        }
        title="Ölüm Belgesi Başvurusu"
        subtitle={`Kasa ${d.vaultShortId} · ${formatDateTr(d.createdAt)}`}
        side={<StateBadge state={d.state} />}
      />
      <Notice kind="error">{task.error}</Notice>
      <Notice kind="success">{done}</Notice>

      <section className="card" aria-labelledby="karsilastir">
        <h2 id="karsilastir">Bilgiler</h2>
        <div className="asset" style={{ borderTop: 'none', margin: 0, padding: 0 }}>
          <dl>
            <dt>Hesaptaki ad soyad</dt>
            <dd>{d.ownerFullName ?? 'Kayıtlı değil'}</dd>
            <dt>Hesaptaki doğum tarihi</dt>
            <dd>{d.ownerBirthDate ? formatDateOnly(d.ownerBirthDate) : 'Kayıtlı değil'}</dd>
            <dt>Hesap e-postası</dt>
            <dd>{d.ownerEmail}</dd>
            <dt>Başvuran mirasçı</dt>
            <dd>{d.heirEmail ?? 'Silinmiş kayıt'}</dd>
            <dt>Ölüm tarihi</dt>
            <dd>{formatDateOnly(d.deathDate)}</dd>
            <dt>Barkod numarası</dt>
            <dd className="mono">{d.barcode}</dd>
            <dt>Belge özeti</dt>
            <dd className="mono small">{d.docSha256}</dd>
            {d.decidedAt && (
              <>
                <dt>Karar zamanı</dt>
                <dd>{formatDateTr(d.decidedAt)}</dd>
              </>
            )}
            {d.rejectReason && (
              <>
                <dt>Ret nedeni</dt>
                <dd>{d.rejectReason}</dd>
              </>
            )}
          </dl>
        </div>
        <div className="actions" style={{ marginTop: '1.6rem' }}>
          <button type="button" className="secondary" onClick={() => void download()} disabled={!d.documentAvailable || !!task.busy}>
            Belgeyi indir
          </button>
          <a href={EDEVLET_URL} target="_blank" rel="noopener noreferrer">
            e-Devlet belge doğrulama ↗
          </a>
        </div>
        <p className="small muted" style={{ marginBottom: 0 }}>
          {d.documentAvailable ? 'Belgeyi her açışın denetim günlüğüne yazılır.' : 'Belgenin saklama süresi doldu ve içeriği silindi.'}
        </p>
      </section>

      {d.state === 'INCELEMEDE' && (
        <div className="two-col even">
          <section className="card" aria-labelledby="onayla">
            <h2 id="onayla">Onayla</h2>
            {identityMissing && (
              <Notice kind="warning" compact>
                Hesapta ad soyad veya doğum tarihi kayıtlı değil; kimlik karşılaştırması eksik kalır.
              </Notice>
            )}
            {!openable && (
              <Notice kind="warning" compact>
                Kasa şu anda bu işlem için uygun durumda değil; onaylanamaz.
              </Notice>
            )}
            <Check label="Barkodu e-Devlet belge doğrulama sayfasında doğruladım" checked={barcodeVerified} onChange={setBarcodeVerified} />
            <Check label="Belgedeki kimlik, hesaptaki ad soyad ve doğum tarihiyle eşleşiyor" checked={identityMatched} onChange={setIdentityMatched} />
            <button type="button" className="block" onClick={approve} disabled={!barcodeVerified || !identityMatched || !openable || !!task.busy}>
              Onayla
            </button>
          </section>
          <section className="card" aria-labelledby="reddet">
            <h2 id="reddet">Reddet</h2>
            <form onSubmit={reject} noValidate>
              <TextArea label="Ret nedeni" required value={reason} onChange={(v) => setReason(v.slice(0, 500))} hint="Mirasçıya aynen iletilir." error={reasonTouched && !reason.trim() ? 'Reddetmek için neden yaz.' : null} />
              <button type="submit" className="secondary block" disabled={!!task.busy}>
                Reddet
              </button>
            </form>
          </section>
        </div>
      )}
      {dialog}
    </>
  );
}
