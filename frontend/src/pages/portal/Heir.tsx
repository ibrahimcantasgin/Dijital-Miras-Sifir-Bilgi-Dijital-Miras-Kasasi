/** Mirasçı portalı (Figma 07, UC-09, Şekil 3.5): mirası olunan kasalar ve erişim talebi; taleplerim; yardım. */
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { generateClaimKeyPair, wrapPrivateKey } from '@dm/crypto';
import { PASSWORD_MIN_LENGTH, STATE_LABELS, type ClaimDto, type PortalHeirVault, type PortalOverview } from '@dm/shared';
import { get, post, errorText } from '../../api';
import { shortName } from '../../format';
import { Badge, Field, LegalNotice, Loading, Notice, PageHeader, Progress, StateBadge, useConfirm, useTask } from '../../ui';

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

function ClaimForm({ v }: { v: PortalHeirVault }) {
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

export function HeirVaultsPage() {
  const { data, error } = usePortal();
  const [selected, setSelected] = useState<string | null>(null);
  const [denied, setDenied] = useState<string | null>(null);
  const sel = data?.heir.find((v) => v.vaultId === selected) ?? null;

  const choose = (v: PortalHeirVault) => {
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
      <PageHeader title="Mirası olduğum kasalar" subtitle="Yetkin olan bir kasa için erişim talebi oluştur." />
      <LegalNotice />
      <Notice kind="error">{error}</Notice>
      {!data && !error && <Loading />}
      {data?.heir.length === 0 && <Notice kind="info">Mirasçı olarak kayıtlı olduğun bir kasa yok.</Notice>}
      {data && data.heir.length > 0 && (
        <section className="card card--tight" aria-label="Kasalar">
          <ul className="list">
            {data.heir.map((v) => {
              const authorized = v.grant === 'AKTIF';
              return (
                <li className="list-row" key={v.vaultId}>
                  <div className="main">
                    <div className="title">{v.ownerEmail}</div>
                    <div className="sub">Kasa durumu: {STATE_LABELS[v.vaultState] ?? v.vaultState}</div>
                  </div>
                  <div className="side">
                    {authorized ? <Badge tone="ok">YETKİLİ</Badge> : <Badge tone="neutral">YETKİ YOK</Badge>}
                    {v.claim ? (
                      <Link to={`/portal/talep/${v.claim.id}`}>Talebi aç</Link>
                    ) : v.vaultState === 'TALEBE_ACIK' ? (
                      <button type="button" className="link" aria-pressed={selected === v.vaultId} onClick={() => choose(v)}>
                        Talep oluştur
                      </button>
                    ) : authorized ? (
                      <span className="muted small">Talebe açık değil</span>
                    ) : null}
                  </div>
                </li>
              );
            })}
          </ul>
        </section>
      )}
      <Notice kind="error">{denied}</Notice>
      {sel && <ClaimForm key={sel.vaultId} v={sel} />}
      {data && data.heir.length > 0 && !sel && !denied && (
        <p className="footnote">Kasa talebe açıldığında e-posta ile bilgilendirilirsin; ardından buradan talep oluşturabilirsin.</p>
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
          <li>Kasa talebe açıldığında e-posta alırsın. Portala e-posta kodunla gir.</li>
          <li>“Kasalarım” sayfasında bir talep parolası belirleyip erişim talebi oluştur. Bu parolayı unutma.</li>
          <li>Yeterli sayıda güvenilir kişi parçasını sunduğunda talebin “ERİŞİME HAZIR” olur ve e-posta alırsın.</li>
          <li>Talebi açıp talep parolanı gir. İçerik yalnız tarayıcında çözülür.</li>
        </ol>
      </section>
      <section className="card">
        <h2>Güvenilir kişiler için</h2>
        <ol>
          <li>Kasa sahibinin sana verdiği parça kartını güvenli bir yerde sakla.</li>
          <li>Bir mirasçı talep oluşturduğunda e-posta alırsın. Portala e-posta kodunla gir.</li>
          <li>
            “Açık Talepler” sayfasında kartındaki parça kodunu yapıştır veya kart dosyasını yükle. Parça, talep anahtarıyla tarayıcında şifrelenip
            gönderilir.
          </li>
        </ol>
        <p className="small muted">Kasa sahibi hayattaysa onay vererek süreci ve tüm talepleri durdurabilir.</p>
      </section>
    </>
  );
}
