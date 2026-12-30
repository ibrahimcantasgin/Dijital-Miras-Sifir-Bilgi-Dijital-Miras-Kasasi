/** Denetim günlüğü (Figma 11, UC-12): tarih, olay türü ve kasa numarasına göre süzme; sayfa başına 50 kayıt; salt okunur. */
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { AuditEvent, AuditResult, formatDateTr, vaultShortId, type AuditItem, type AuditPage as AuditPageDto } from '@dm/shared';
import { get, errorText } from '../../api';
import { Badge, Field, Loading, Notice, PageHeader, Select } from '../../ui';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const EVENT_LABELS: Record<string, string> = {
  KAYIT: 'Hesap kaydı',
  EPOSTA_DOGRULAMA: 'E-posta doğrulama',
  GIRIS_BASARILI: 'Giriş',
  GIRIS_BASARISIZ: 'Giriş',
  OTP_GIRIS_BASARILI: 'Kodla giriş',
  OTP_GIRIS_BASARISIZ: 'Kodla giriş',
  CIKIS: 'Çıkış',
  KASA_OLUSTURMA: 'Kasa oluşturma',
  VARLIK_OLUSTURMA: 'Varlık ekleme',
  MIRASCI_EKLEME: 'Mirasçı ekleme',
  MIRASCI_DUZENLEME: 'Mirasçı düzenleme',
  MIRASCI_SILME: 'Mirasçı silme',
  YETKI_DEGISIKLIGI: 'Yetki değişikliği',
  ESIK_DEGISIKLIGI: 'Eşik değişikliği',
  PARCA_DAGITIMI: 'Parça dağıtımı',
  PARCA_TESLIM: 'Parça teslimi',
  ANAHTAR_YENILEME: 'Anahtar yenileme',
  KASA_DURUM_DEGISIKLIGI: 'Kasa durumu',
  SUREC_BASLAMA: 'Onay süreci başladı (eski sürüm)',
  SUREC_KADEME: 'Sayaç uyarısı gönderildi',
  SUREC_IPTAL: 'Açılan kasa kapatıldı',
  SUREC_SURE_DOLDU: 'Süre doldu, kasa açıldı',
  SAYAC_DURDU: 'Sayaç durdu',
  SAYAC_DEVAM: 'Sayaç devam etti',
  AYDINLATMA_OKUNDU: 'Aydınlatma metni okundu',
  TELEFON_DEGISIKLIGI: 'Telefon değişikliği',
  KASA_ACILDI: 'Kasa belgeyle açıldı',
  BELGE_BASVURUSU: 'Ölüm belgesi başvurusu',
  BELGE_BASVURUSU_RED: 'Ölüm belgesi başvurusu',
  BELGE_GORUNTULEME: 'Ölüm belgesi açıldı',
  BELGE_ONAY: 'Ölüm belgesi onayı',
  BELGE_RET: 'Ölüm belgesi reddi',
  BELGE_IPTAL: 'Ölüm belgesi iptali',
  BELGE_SILINDI: 'Ölüm belgesi içeriği silindi',
  YASAM_KANITI: 'Yaşam kanıtı',
  ARALIK_DEGISIKLIGI: 'Aralık değişikliği (eski sürüm)',
  PAROLA_DEGISIKLIGI: 'Parola değişikliği',
  TALEP_OLUSTURMA: 'Talep oluşturma',
  TALEP_RED: 'Talep reddi',
  TALEP_ERISIME_HAZIR: 'Talep erişime hazır',
  TALEP_IPTAL: 'Talep iptali',
  PARCA_SUNUMU_KABUL: 'Parça sunumu',
  PARCA_SUNUMU_RED: 'Parça sunumu',
  PARCA_DISLANDI: 'Parça dışlandı',
  GORUNTULEME: 'İçerik görüntüleme',
  EPOSTA_HATASI: 'E-posta',
  YETKISIZ_ERISIM: 'Yetkisiz erişim',
};

const FILTER_LABELS: Record<string, string> = {
  ...EVENT_LABELS,
  GIRIS_BASARILI: 'Giriş (başarılı)',
  GIRIS_BASARISIZ: 'Giriş (başarısız)',
  OTP_GIRIS_BASARILI: 'Kodla giriş (başarılı)',
  OTP_GIRIS_BASARISIZ: 'Kodla giriş (başarısız)',
  BELGE_BASVURUSU: 'Ölüm belgesi başvurusu (kabul)',
  BELGE_BASVURUSU_RED: 'Ölüm belgesi başvurusu (ret)',
  PARCA_SUNUMU_KABUL: 'Parça sunumu (kabul)',
  PARCA_SUNUMU_RED: 'Parça sunumu (ret)',
};

const ROLE_LABELS: Record<string, string> = { SAHIP: 'Sahip', PORTAL: 'Portal', YONETICI: 'Yönetici', SISTEM: 'Sistem', ZAMANLAYICI: 'Zamanlayıcı', ANONIM: 'Anonim' };

const reasonText = (r: string) => r.toLocaleLowerCase('tr-TR').replace(/_/g, ' ');

function Result({ i }: { i: AuditItem }) {
  if (i.result === AuditResult.BASARILI) return <Badge tone="ok">{i.event === 'PARCA_SUNUMU_KABUL' ? 'Kabul' : 'Başarılı'}</Badge>;
  if (i.result === AuditResult.REDDEDILDI) return <Badge tone="danger">{i.reason ? `Ret: ${reasonText(i.reason)}` : 'Ret'}</Badge>;
  return <Badge tone="danger">{i.event === 'EPOSTA_HATASI' ? 'SMTP hatası' : i.reason ? reasonText(i.reason) : 'Başarısız'}</Badge>;
}

export function AuditPage() {
  const [filters, setFilters] = useState({ from: '', to: '', event: '', vaultId: '' });
  const [applied, setApplied] = useState(filters);
  const [page, setPage] = useState(1);
  const [data, setData] = useState<AuditPageDto | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const vaultErr = filters.vaultId && !UUID_RE.test(filters.vaultId) ? 'Kasa numarası UUID biçiminde olmalı.' : null;
  const rangeErr = filters.from && filters.to && filters.from > filters.to ? 'Bitiş, başlangıçtan önce olamaz.' : null;

  const load = useCallback(async () => {
    const q = new URLSearchParams();
    if (applied.from) q.set('from', new Date(`${applied.from}T00:00:00`).toISOString());
    if (applied.to) q.set('to', new Date(`${applied.to}T23:59:59.999`).toISOString());
    if (applied.event) q.set('event', applied.event);
    if (applied.vaultId) q.set('vaultId', applied.vaultId);
    q.set('page', String(page));
    setLoading(true);
    try {
      setData(await get<AuditPageDto>(`/admin/audit?${q.toString()}`));
      setErr(null);
    } catch (e) {
      setErr(errorText(e));
    } finally {
      setLoading(false);
    }
  }, [applied, page]);
  useEffect(() => {
    void load();
  }, [load]);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (vaultErr || rangeErr) return;
    setPage(1);
    setApplied(filters);
  };
  const pages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;

  return (
    <>
      <PageHeader title="Denetim Günlüğü" subtitle="Kayıtlar salt okunur; kişisel veri maskelenir." />
      <form className="filters" onSubmit={submit} noValidate aria-label="Süzgeçler">
        <Field label="Başlangıç" type="date" value={filters.from} onChange={(e) => setFilters({ ...filters, from: e.target.value })} />
        <Field label="Bitiş" type="date" value={filters.to} onChange={(e) => setFilters({ ...filters, to: e.target.value })} error={rangeErr} />
        <Select
          label="Olay türü"
          value={filters.event}
          onChange={(e) => setFilters({ ...filters, event: e.target.value })}
          options={[{ value: '', label: 'Tümü' }, ...Object.values(AuditEvent).map((v) => ({ value: v, label: FILTER_LABELS[v] ?? v }))]}
        />
        <Field
          label="Kasa"
          placeholder="Kasa UUID"
          value={filters.vaultId}
          onChange={(e) => setFilters({ ...filters, vaultId: e.target.value.trim() })}
          error={vaultErr}
          spellCheck={false}
        />
        <div className="btn-cell">
          <button type="submit" className="block" style={{ minWidth: '10rem' }} disabled={loading}>
            Filtrele
          </button>
        </div>
      </form>
      <Notice kind="error">{err}</Notice>
      {!data && !err && <Loading />}
      {data && data.items.length === 0 && <div className="empty">Seçilen ölçütlere uyan kayıt bulunamadı.</div>}
      {data && data.items.length > 0 && (
        <>
          <div className="card table-card">
            <div className="table-wrap">
              <table>
                <caption className="sr-only">
                  Denetim kayıtları, toplam {data.total}, sayfa {data.page}/{pages}
                </caption>
                <thead>
                  <tr>
                    <th scope="col">Zaman</th>
                    <th scope="col">Olay</th>
                    <th scope="col">Aktör</th>
                    <th scope="col">Kasa</th>
                    <th scope="col">Sonuç</th>
                  </tr>
                </thead>
                <tbody>
                  {data.items.map((i) => (
                    <tr key={i.id}>
                      <td style={{ whiteSpace: 'nowrap' }}>{formatDateTr(i.at)}</td>
                      <td>{EVENT_LABELS[i.event] ?? i.event}</td>
                      <td>
                        {ROLE_LABELS[i.actorRole] ?? i.actorRole}
                        {i.actorId && <span className="mono small muted"> · {i.actorId.slice(0, 8).toUpperCase()}</span>}
                      </td>
                      <td className="mono">{i.vaultId ? vaultShortId(i.vaultId) : '—'}</td>
                      <td>
                        <Result i={i} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
          <div className="pager">
            <span role="status">
              Toplam {data.total} kayıt · Sayfa {data.page}/{pages}
            </span>
            <button type="button" className="secondary" disabled={page <= 1 || loading} onClick={() => setPage(page - 1)}>
              Önceki
            </button>
            <button type="button" className="secondary" disabled={page >= pages || loading} onClick={() => setPage(page + 1)}>
              Sonraki
            </button>
          </div>
        </>
      )}
    </>
  );
}
