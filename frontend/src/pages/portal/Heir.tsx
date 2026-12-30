/**
 * Mirasçı portalı (Figma 07, UC-09, Şekil 3.5): mirası olunan kasalar, ölüm belgesi, erişim talebi; taleplerim; yardım.
 * Ölüm belgesi onaylandıysa kasa doğrudan (VaultOpen.tsx), süre dolduysa güvenilir kişilerin parçalarıyla açılır.
 */
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { generateClaimKeyPair, wrapPrivateKey } from '@dm/crypto';
import {
  isPastOrTodayDate,
  ACCEPT_ANY_CERT_FILE,
  isValidBarcode,
  isValidFullName,
  isValidPhone,
  LIVENESS_DAYS,
  MAX_CERT_BYTES,
  normalizeFullName,
  PASSWORD_MIN_LENGTH,
  STATE_LABELS,
  todayTr,
  type ClaimDto,
  type PortalCertificate,
  type PortalHeirVault,
  type PortalOverview,
} from '@dm/shared';
import { get, post, errorText } from '../../api';
import { formatDay, shortName } from '../../format';
import { Badge, Check, Field, LegalNotice, Loading, Notice, PageHeader, Progress, StateBadge, useConfirm, useTask } from '../../ui';

export function usePortal() {
  const [data, setData] = useState<PortalOverview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const reload = useCallback(async () => {
    try {
      setData(await get<PortalOverview>('/portal/vaults'));
      setError(null);
    } catch (e) {
      setError(errorText(e));
    }
  }, []);
  useEffect(() => {
    void reload();
  }, [reload]);
  return { data, error, reload };
}

export function ClaimForm({ v }: { v: PortalHeirVault }) {
  const nav = useNavigate();
  const [p1, setP1] = useState('');
  const [p2, setP2] = useState('');
  const [touched, setTouched] = useState(false);
  const task = useTask();
  const { ask, dialog } = useConfirm();
  const errs = {
    p1: p1.length < PASSWORD_MIN_LENGTH ? `Talep parolası en az ${PASSWORD_MIN_LENGTH} karakter olmalı.` : null,
    p2: p1 !== p2 ? 'Parolalar eşleşmiyor.' : null,
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    setTouched(true);
    if (errs.p1 || errs.p2) return;
    ask({
      title: 'Erişim talebi gönder',
      body: (
        <>
          <p>Kasa sahibine ve güvenilir kişilere bildirim gönderilecek. Sahip hayattaysa onay vererek talebi iptal edebilir.</p>
          <p>Talep parolanı unutma: içerik yalnız bu parolayla açılır ve sunucu bu parolayı bilmez.</p>
        </>
      ),
      confirmText: 'Talebi gönder',
      action: () =>
        void task.run(async (step) => {
          step('Talep anahtar çifti üretiliyor…', 25);
          const kp = await generateClaimKeyPair();
          step('Özel anahtar talep parolasıyla sarmalanıyor…', 60);
          const wrappedPrivateKey = await wrapPrivateKey(kp.privateKey, p1);
          step('Talep gönderiliyor…', 85);
          const c = await post<ClaimDto>('/claims', { vaultId: v.vaultId, publicKey: kp.publicKeyB64, wrappedPrivateKey });
          setP1('');
          setP2('');
          nav(`/portal/talep/${c.id}`);
        }),
    });
  };
  return (
    <section className="card" aria-labelledby="talep-olustur">
      <h2 id="talep-olustur" style={{ marginBottom: '0.8rem' }}>
        Talep oluştur · {shortName(v.ownerEmail)} kasası
      </h2>
      <form onSubmit={submit} noValidate>
        <Notice kind="error" compact>
          {task.error}
        </Notice>
        <div className="form-grid">
          <Field
            label={`Talep parolası (en az ${PASSWORD_MIN_LENGTH})`}
            type="password"
            autoComplete="new-password"
            required
            value={p1}
            onChange={(e) => setP1(e.target.value)}
            error={touched ? errs.p1 : null}
          />
          <Field
            label="Talep parolası (tekrar)"
            type="password"
            autoComplete="new-password"
            required
            value={p2}
            onChange={(e) => setP2(e.target.value)}
            error={touched ? errs.p2 : null}
          />
        </div>
        <p className="muted" style={{ margin: '0 0 1.3rem' }}>
          Bu parola sunucuya gönderilmez ve kurtarılamaz.
        </p>
        {task.busy && <Progress text={task.busy.text} value={task.busy.value} />}
        <button type="submit" disabled={!!task.busy}>
          Talebi Gönder
        </button>
      </form>
      {dialog}
    </section>
  );
}

function readBase64(f: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).split(',', 2)[1] ?? '');
    r.onerror = () => reject(r.error);
    r.readAsDataURL(f);
  });
}

/** UC-13: ölüm belgesi sun */
function CertificateForm({ v, onDone, onCancel }: { v: PortalHeirVault; onDone(): void; onCancel(): void }) {
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [barcode, setBarcode] = useState('');
  const [deathDate, setDeathDate] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [fileErr, setFileErr] = useState<string | null>(null);
  const [confirmed, setConfirmed] = useState(false);
  const [touched, setTouched] = useState(false);
  const task = useTask();
  const errs = {
    name: !isValidFullName(normalizeFullName(name)) ? 'Adını ve soyadını harflerle yaz (ör. Ayşe Yılmaz).' : null,
    phone: !isValidPhone(phone.trim()) ? 'Geçerli bir telefon numarası gir (ör. +90 555 000 00 00).' : null,
    barcode: !isValidBarcode(barcode.trim()) ? 'Belgedeki barkod numarasını gir (6–40 harf, rakam veya tire).' : null,
    deathDate: !isPastOrTodayDate(deathDate, new Date()) ? 'Geçerli bir ölüm tarihi gir; gelecekte olamaz.' : null,
    file: fileErr ?? (!file ? ACCEPT_ANY_CERT_FILE ? 'Ölüm belgesinin dosyasını seç.' : 'Ölüm belgesinin PDF dosyasını seç.' : null),
    confirmed: !confirmed ? 'Göndermek için kutuyu işaretle.' : null,
  };
  const pick = async (f: File | null) => {
    setFile(f);
    setFileErr(null);
    if (!f) return;
    if (f.size > MAX_CERT_BYTES) return setFileErr('Dosya 5 MB sınırını aşıyor.');
    if (!f.size) return setFileErr('Bu dosya boş.');
    if (!ACCEPT_ANY_CERT_FILE && (await f.slice(0, 5).text()) !== '%PDF-') setFileErr('Bu dosya PDF değil.');
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    setTouched(true);
    if (Object.values(errs).some(Boolean)) return;
    void task.run(async (step) => {
      step('Belge hazırlanıyor…', 30);
      const document = await readBase64(file!);
      step('Belge gönderiliyor…', 70);
      await post(`/portal/vaults/${v.vaultId}/death-certificate`, {
        applicantName: normalizeFullName(name),
        applicantPhone: phone.trim(),
        barcode: barcode.trim(),
        deathDate,
        document,
        confirmed: true,
      });
      onDone();
    });
  };
  return (
    <section className="card" aria-labelledby="belge-sun">
      <h2 id="belge-sun" style={{ marginBottom: '0.8rem' }}>
        Ölüm belgesi sun · {shortName(v.ownerEmail)}
      </h2>
      <p className="muted" style={{ marginTop: 0 }}>
        Belgeyi sistem yöneticisi inceler ve gerekirse seni arar. Onaylanırsa bu kişinin bütün kasaları yetkili mirasçılarına doğrudan açılır. Kasa
        sahibine hemen bildirim gider; hayattaysa giriş yaparak başvuruyu iptal eder.
      </p>
      <form onSubmit={submit} noValidate>
        <Notice kind="error" compact>
          {task.error}
        </Notice>
        <div className="form-grid">
          <Field label="Adın soyadın" required autoComplete="name" maxLength={100} value={name} onChange={(e) => setName(e.target.value)} error={touched ? errs.name : null} />
          <Field label="Telefonun" type="tel" required autoComplete="tel" maxLength={21} value={phone} onChange={(e) => setPhone(e.target.value)} error={touched ? errs.phone : null} />
          <Field label="Barkod numarası" required autoComplete="off" spellCheck={false} maxLength={40} value={barcode} onChange={(e) => setBarcode(e.target.value)} error={touched ? errs.barcode : null} />
          <Field
            label="Ölüm tarihi"
            type="date"
            required
            max={todayTr(new Date())}
            value={deathDate}
            onChange={(e) => setDeathDate(e.target.value)}
            error={touched ? errs.deathDate : null}
          />
          <Field
            className="full"
            label={ACCEPT_ANY_CERT_FILE ? 'Ölüm belgesi (en çok 5 MB)' : 'Ölüm belgesi (PDF, en çok 5 MB)'}
            type="file"
            required
            accept={ACCEPT_ANY_CERT_FILE ? undefined : 'application/pdf,.pdf'}
            onChange={(e) => void pick(e.target.files?.[0] ?? null)}
            error={fileErr ?? (touched ? errs.file : null)}
            hint="Belgede ölüm nedeni yazıyorsa üzerini kapat. Belge şifreli saklanır, yalnız yönetici açar ve karardan 30 gün sonra silinir."
          />
        </div>
        <Check
          label="Yazdığım bilgilerin ve belgenin doğru olduğunu beyan ederim."
          checked={confirmed}
          onChange={setConfirmed}
          error={touched ? errs.confirmed : null}
        />
        {task.busy && <Progress text={task.busy.text} value={task.busy.value} />}
        <div className="actions">
          <button type="submit" disabled={!!task.busy}>
            Başvuruyu Gönder
          </button>
          <button type="button" className="secondary" onClick={onCancel} disabled={!!task.busy}>
            Vazgeç
          </button>
        </div>
      </form>
    </section>
  );
}

function CertificateStatus({ c }: { c: PortalCertificate }) {
  return (
    <div className="sub" style={{ marginTop: '0.35rem' }}>
      Ölüm belgesi başvurusu ({formatDay(c.createdAt)}): <strong>{STATE_LABELS[c.state]}</strong>
      {c.state === 'REDDEDILDI' && c.rejectReason && ` · Neden: ${c.rejectReason}`}
    </div>
  );
}

/** Kasa açılınca aranacak güvenilir kişiler */
export function TrusteeContacts({ v }: { v: PortalHeirVault }) {
  if (!v.trustees.length) return null;
  return (
    <section className="card" aria-label={`${v.ownerEmail} kasasının güvenilir kişileri`}>
      <h2>Güvenilir kişiler · {shortName(v.ownerEmail)} kasası</h2>
      <p className="card-sub">Bu kişilerden anahtar parçalarını portala girmelerini iste. Parça kodunu sana göndermelerine gerek yok.</p>
      <ul className="list">
        {v.trustees.map((t) => (
          <li className="list-row" key={t.email}>
            <div className="main">
              <div className="title">{t.fullName ?? t.email}</div>
              <div className="sub">
                {t.fullName && <a href={`mailto:${t.email}`}>{t.email}</a>}
                {t.phone && (
                  <>
                    {' · '}
                    <a href={`tel:${t.phone.replace(/[^+\d]/g, '')}`}>{t.phone}</a>
                  </>
                )}
              </div>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}

export function HeirVaultsPage() {
  const { data, error, reload } = usePortal();
  const [certFor, setCertFor] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [denied, setDenied] = useState<string | null>(null);
  const sel = data?.heir.find((v) => v.vaultId === selected) ?? null;

  const cert = data?.heir.find((v) => v.vaultId === certFor) ?? null;

  const choose = (v: PortalHeirVault) => {
    setCertFor(null);
    setMsg(null);
    if (v.grant !== 'AKTIF') {
      setSelected(null);
      setDenied(`${v.ownerEmail} kasası için erişim yetkin yok.`);
      return;
    }
    setDenied(null);
    setSelected(v.vaultId);
  };

  return (
    <>
      <PageHeader title="Mirası olduğum kasalar" subtitle="Kasa sahibi vefat ettiyse ölüm belgesini sun; kasa açıldıysa buradan gir." />
      <LegalNotice />
      <Notice kind="error">{error}</Notice>
      {!data && !error && <Loading />}
      {data?.heir.length === 0 && <Notice kind="info">Mirasçı olarak kayıtlı olduğun bir kasa yok.</Notice>}
      {data && data.heir.length > 0 && (
        <section className="card card--tight" aria-label="Kasalar">
          <ul className="list">
            {data.heir.map((v) => {
              const authorized = v.grant === 'AKTIF';
              const direct = v.openedBy === 'OLUM_BELGESI';
              const canSubmit = authorized && !v.certificatePending && !direct;
              return (
                <li className="list-row" key={v.vaultId}>
                  <div className="main">
                    <div className="title">{v.ownerEmail}</div>
                    <div className="sub">
                      Kasa {v.shortId} ·{' '}
                      {direct ? 'Ölüm belgesiyle açıldı' : v.vaultState === 'TALEBE_ACIK' ? 'Süre dolduğu için açıldı, anahtar parçaları bekleniyor' : 'Kapalı'}
                    </div>
                    {v.certificate && <CertificateStatus c={v.certificate} />}
                    {v.certificatePending && v.certificate?.state !== 'INCELEMEDE' && <div className="sub">Başka bir mirasçının sunduğu ölüm belgesi inceleniyor.</div>}
                  </div>
                  <div className="side">
                    {authorized ? <Badge tone="ok">YETKİLİ</Badge> : <Badge tone="neutral">YETKİ YOK</Badge>}
                    {authorized && direct && (
                      <Link className="btn" to={`/portal/kasa/${v.vaultId}`}>
                        Kasayı aç
                      </Link>
                    )}
                    {v.claim ? (
                      <Link to={`/portal/talep/${v.claim.id}`}>Talebi aç</Link>
                    ) : v.vaultState === 'TALEBE_ACIK' && !direct ? (
                      <button type="button" className="link" aria-pressed={selected === v.vaultId} onClick={() => choose(v)}>
                        Talep oluştur
                      </button>
                    ) : null}
                    {canSubmit && (
                      <button
                        type="button"
                        className="link"
                        aria-pressed={certFor === v.vaultId}
                        onClick={() => {
                          setSelected(null);
                          setDenied(null);
                          setMsg(null);
                          setCertFor(v.vaultId);
                        }}
                      >
                        Ölüm belgesi sun
                      </button>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        </section>
      )}
      <Notice kind="error">{denied}</Notice>
      <Notice kind="success">{msg}</Notice>
      {cert && (
        <CertificateForm
          key={cert.vaultId}
          v={cert}
          onCancel={() => setCertFor(null)}
          onDone={() => {
            setCertFor(null);
            setMsg('Başvurun alındı ve incelemeye gönderildi. Karar e-posta ile bildirilir.');
            void reload();
          }}
        />
      )}
      {sel && <ClaimForm key={sel.vaultId} v={sel} />}
      {data?.heir.map((v) => <TrusteeContacts key={v.vaultId} v={v} />)}
      {data && data.heir.length > 0 && !sel && !cert && !denied && !data?.heir.some((v) => v.vaultState === 'TALEBE_ACIK') && (
        <p className="footnote">Kasa açıldığında e-posta ile bilgilendirilirsin; ardından buradan girersin.</p>
      )}
    </>
  );
}

export function HeirClaimsPage() {
  const { data, error } = usePortal();
  const claims = data?.heir.filter((v) => v.claim) ?? [];
  return (
    <>
      <PageHeader title="Taleplerim" subtitle="Oluşturduğun erişim taleplerinin durumu." />
      <Notice kind="error">{error}</Notice>
      {!data && !error && <Loading />}
      {data && claims.length === 0 && (
        <Notice kind="info">
          Açık talebin yok. Talep oluşturmak için <Link to="/portal/kasalar">Kasalarım</Link> sayfasına git.
        </Notice>
      )}
      {claims.length > 0 && (
        <section className="card card--tight">
          <ul className="list">
            {claims.map((v) => (
              <li className="list-row" key={v.claim!.id}>
                <div className="main">
                  <div className="title">{v.ownerEmail} kasası</div>
                  <div className="sub">
                    {v.claim!.count} / {v.claim!.k} parça
                  </div>
                </div>
                <div className="side">
                  <StateBadge state={v.claim!.state} />
                  <Link to={`/portal/talep/${v.claim!.id}`}>Aç</Link>
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}

export function HelpPage() {
  return (
    <>
      <PageHeader title="Yardım" subtitle="Mirasçı ve güvenilir kişi portalı nasıl çalışır?" />
      <LegalNotice />
      <section className="card">
        <h2>Mirasçılar için</h2>
        <ol>
          <li>
            <strong>Ölüm belgesiyle:</strong> “Kasalarım” sayfasında “Ölüm belgesi sun”a bas; adını, telefonunu, barkod numarasını, ölüm tarihini ve belgeyi gönder. Yönetici
            belgeyi inceler, gerekirse seni arar.
          </li>
          <li>
            Belge onaylanırsa bu kişinin yetkili olduğun bütün kasaları doğrudan açılır. “Kasayı aç”a basman yeterlidir; güvenilir kişileri beklemezsin.
          </li>
          <li>Belge reddedilirse nedeni e-postayla gelir ve yeniden başvurabilirsin.</li>
          <li>
            <strong>Belge sunulmazsa:</strong> Kasa sahibi {LIVENESS_DAYS} gün hiç giriş yapmazsa sana ve güvenilir kişilere e-posta gelir. “Talep oluştur”a bas ve bir talep parolası
            belirle. Bu parolayı unutma.
          </li>
          <li>Yeterli sayıda güvenilir kişi parçasını girdiğinde e-posta alırsın; talebi açıp talep parolanı gir.</li>
          <li>İçerik her iki yolda da yalnız tarayıcında çözülür.</li>
        </ol>
      </section>
      <section className="card">
        <h2>Güvenilir kişiler için</h2>
        <ol>
          <li>Kasa sahibinin sana verdiği parça kartını güvenli bir yerde sakla.</li>
          <li>
            Kasa sahibi {LIVENESS_DAYS} gün giriş yapmazsa e-posta alırsın. Adın, e-posta adresin ve varsa telefonun kasanın yetkili mirasçılarına iletilir. Ölüm belgesi onaylanırsa
            genelde senden bir işlem istenmez.
          </li>
          <li>Portala e-posta kodunla gir. Kod, bir mirasçı erişim talebi oluşturduktan sonra girilebilir; talep oluşunca da e-posta alırsın.</li>
          <li>
            “Açık Talepler” sayfasında kartındaki parça kodunu bir kez gir veya kart dosyasını yükle. Kod, o kasadaki her açık talep için tarayıcında ayrı
            ayrı şifrelenip gönderilir. Kasa içeriğini göremezsin.
          </li>
        </ol>
        <p className="small muted">Kasa sahibi hayattaysa giriş yaptığı anda süreç, belge başvurusu ve tüm talepler iptal olur.</p>
      </section>
    </>
  );
}
