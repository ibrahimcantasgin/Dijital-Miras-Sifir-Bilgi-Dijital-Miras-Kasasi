/**
 * Yönetici: ölüm belgesi başvuruları ve karar sayfası (UC-14). Barkod e-Devlet'in belge doğrulama sayfasında yönetici
 * tarafından elle denetlenir; uygulama e-Devlet'e istek göndermez, yalnız dış bağlantı verir. Yönetici gerekirse sahibe
 * veya başvurana kayıtlı iletişim bilgisinden ulaşır. Başvuru sürerken sahibin sayacı durur.
 */
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Link, useParams } from 'react-router-dom';
import { DAY_MS, fileExtension, formatDateTr, STATE_LABELS, vaultShortId, type AdminCertificateDetail, type AdminCertificateItem } from '@dm/shared';
import { errorText, get, getBlob, post } from '../../api';
import { formatDateOnly } from '../../format';
import { Check, downloadBlob, Loading, Notice, PageHeader, StateBadge, TextArea, useConfirm, useTask } from '../../ui';

const EDEVLET_URL = 'https://www.turkiye.gov.tr/belge-dogrulama';

/** Kaç gündür bekliyor: inceleme sürdükçe sahibin sayacı durduğu için geciken başvuru iki açılış yolunu da kapatır */
function waitText(createdAt: string): string {
  const d = Math.floor((Date.now() - new Date(createdAt).getTime()) / DAY_MS);
  return d < 1 ? 'bugün geldi' : `${d} gündür bekliyor`;
}

const Tel = ({ phone }: { phone: string }) => <a href={`tel:${phone.replace(/[^+\d]/g, '')}`}>{phone}</a>;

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
                    Başvuru {formatDateTr(i.createdAt)}
                    {i.state === 'INCELEMEDE' && ` · ${waitText(i.createdAt)}`}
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

  const opening = d.vaults.filter((v) => v.activeHeirs > 0);
  const missing = opening.filter((v) => !v.releaseReady).length;
  const identityMissing = !d.ownerFullName || !d.ownerBirthDate;

  const download = () =>
    task.run(async () => {
      const doc = await getBlob(`/admin/death-certificates/${d.id}/document`);
      const ext = fileExtension(new Uint8Array(await doc.arrayBuffer()));
      downloadBlob(`olum-belgesi-${vaultShortId(d.id)}.${ext}`, doc, ext === 'pdf' ? 'application/pdf' : 'application/octet-stream');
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
          <strong>{d.ownerEmail}</strong> hesabının {opening.length} kasası hemen yetkili mirasçılarına açılacak ve güvenilir kişiler devre dışı kalacak. Mirasçılar kasaya
          girdikten sonra bu karar geri alınamaz.
        </p>
      ),
      confirmText: 'Onayla ve kasaları aç',
      danger: true,
      action: () => decide({ decision: 'ONAYLA', barcodeVerified, identityMatched }, 'Başvuru onaylandı; kasalar mirasçılara açıldı.'),
    });
  const reject = (e: FormEvent) => {
    e.preventDefault();
    setReasonTouched(true);
    if (!reason.trim()) return;
    ask({
      title: 'Başvuruyu reddet',
      body: <p>Yazdığın neden mirasçıya e-postayla iletilecek. Kasalar kapalı kalır, sahibin sayacı kaldığı günden devam eder ve mirasçı yeniden başvurabilir.</p>,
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
        subtitle={`${d.ownerEmail} · ${formatDateTr(d.createdAt)}`}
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
        <h3>İletişim</h3>
        <p className="small muted" style={{ margin: '0 0 0.6rem' }}>
          Şüphen varsa önce kasa sahibine, sonra başvurana ulaş. Sahip hayattaysa giriş yapması yeterlidir; başvuru kendiliğinden iptal olur.
        </p>
        <div className="asset" style={{ borderTop: 'none', margin: 0, padding: 0 }}>
          <dl>
            <dt>Kasa sahibi</dt>
            <dd>
              <a href={`mailto:${d.ownerEmail}`}>{d.ownerEmail}</a>
              {d.ownerPhone ? (
                <>
                  {' · '}
                  <Tel phone={d.ownerPhone} />
                </>
              ) : (
                ' · telefon kayıtlı değil'
              )}
            </dd>
            <dt>Başvuran mirasçı</dt>
            <dd>
              {d.applicantName && `${d.applicantName} · `}
              {d.heirEmail ? <a href={`mailto:${d.heirEmail}`}>{d.heirEmail}</a> : 'Silinmiş kayıt'}
              {d.applicantPhone && (
                <>
                  {' · '}
                  <Tel phone={d.applicantPhone} />
                </>
              )}
            </dd>
          </dl>
        </div>
        <h3>Kasalar</h3>
        <ul className="list">
          {d.vaults.map((v) => (
            <li className="list-row" key={v.shortId}>
              <div className="main">
                <div className="title">Kasa {v.shortId}</div>
                <div className="sub">
                  {v.activeHeirs === 0 ? 'Yetkili mirasçısı yok; onayda açılmaz' : `${v.activeHeirs} yetkili mirasçı${v.releaseReady ? '' : ' · doğrudan açılamaz'}`}
                </div>
              </div>
              <div className="side">
                <StateBadge state={v.state} label={STATE_LABELS[v.state]} />
              </div>
            </li>
          ))}
        </ul>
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
            {missing > 0 && (
              <Notice kind="info" compact>
                {missing} kasa eski sürümde oluşturulmuş ve sahibi sonradan giriş yapmamış. Bu kasalar yalnız güvenilir kişilerin parçalarıyla açılabilir.
              </Notice>
            )}
            <Check label="Barkodu e-Devlet belge doğrulama sayfasında doğruladım" checked={barcodeVerified} onChange={setBarcodeVerified} />
            <Check label="Belgedeki kimlik, hesaptaki ad soyad ve doğum tarihiyle eşleşiyor" checked={identityMatched} onChange={setIdentityMatched} />
            <button type="button" className="block" onClick={approve} disabled={!barcodeVerified || !identityMatched || !!task.busy}>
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
