/** Mirasçı portalı: kasalar ve erişim talebi (UC-09, Şekil 3.5), taleplerim ve yardım. */
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { generateClaimKeyPair, wrapPrivateKey } from '@dm/crypto';
import { PASSWORD_MIN_LENGTH, type ClaimDto, type PortalHeirVault, type PortalOverview } from '@dm/shared';
import { get, post, errorText } from '../../api';
import { Field, LegalNotice, Notice, Progress, StateBadge, useConfirm, useTask } from '../../ui';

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
    p1: p1.length < PASSWORD_MIN_LENGTH ? `Talep parolası en az ${PASSWORD_MIN_LENGTH} karakter olmalıdır.` : null,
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
          <p>Talep parolanızı unutmayın: içerik yalnız bu parolayla açılır ve sunucu bu parolayı bilmez.</p>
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
    <form onSubmit={submit} noValidate>
      <Notice kind="error">{task.error}</Notice>
      <Field label="Talep parolası" type="password" autoComplete="new-password" required value={p1} onChange={(e) => setP1(e.target.value)} error={touched ? errs.p1 : null} hint="İçeriği görüntülerken bu parola istenir." />
      <Field label="Talep parolası (tekrar)" type="password" autoComplete="new-password" required value={p2} onChange={(e) => setP2(e.target.value)} error={touched ? errs.p2 : null} />
      {task.busy && <Progress text={task.busy.text} value={task.busy.value} />}
      <div className="actions">
        <button type="submit" disabled={!!task.busy}>
          Erişim talebi oluştur
        </button>
      </div>
      {dialog}
    </form>
  );
}

export function HeirVaultsPage() {
  const { data, error } = usePortal();
  return (
    <>
      <h1>Kasalarım</h1>
      <LegalNotice />
      <Notice kind="error">{error}</Notice>
      {data?.heir.length === 0 && <Notice kind="info">Mirasçı olarak kayıtlı olduğunuz bir kasa yok.</Notice>}
      {data?.heir.map((v) => (
        <div className="card" key={v.vaultId}>
          <div className="row">
            <h2 style={{ margin: 0 }} className="mono">
              {v.shortId}
            </h2>
            <StateBadge state={v.vaultState} />
          </div>
          <p className="small">
            Kasa sahibi: <span style={{ overflowWrap: 'anywhere' }}>{v.ownerEmail}</span> · Erişim yetkiniz: <StateBadge state={v.grant} />
          </p>
          {v.claim ? (
            <p>
              Talebiniz: <StateBadge state={v.claim.state} /> ({v.claim.count}/{v.claim.k} parça) · <Link to={`/portal/talep/${v.claim.id}`}>Talebi aç</Link>
            </p>
          ) : v.vaultState === 'TALEBE_ACIK' ? (
            <ClaimForm v={v} />
          ) : (
            <p className="muted small">Kasa şu anda talebe açık değil. Kasa talebe açıldığında e-posta ile bilgilendirilirsiniz.</p>
          )}
        </div>
      ))}
    </>
  );
}

export function HeirClaimsPage() {
  const { data, error } = usePortal();
  const claims = data?.heir.filter((v) => v.claim) ?? [];
  return (
    <>
      <h1>Taleplerim</h1>
      <Notice kind="error">{error}</Notice>
      {data && claims.length === 0 && <Notice kind="info">Açık talebiniz yok.</Notice>}
      {claims.map((v) => (
        <div className="card row" key={v.claim!.id}>
          <span className="mono">{v.shortId}</span>
          <StateBadge state={v.claim!.state} />
          <span>
            {v.claim!.count}/{v.claim!.k} parça
          </span>
          <span className="spacer" />
          <Link to={`/portal/talep/${v.claim!.id}`}>Aç</Link>
        </div>
      ))}
    </>
  );
}

export function HelpPage() {
  return (
    <div className="card">
      <h1>Yardım</h1>
      <LegalNotice />
      <h2>Mirasçılar için</h2>
      <ol>
        <li>Kasa talebe açıldığında e-posta alırsınız. Portala e-posta kodunuzla girin.</li>
        <li>“Kasalarım” sayfasında bir talep parolası belirleyip erişim talebi oluşturun. Bu parolayı unutmayın.</li>
        <li>Yeterli sayıda güvenilir kişi parçasını sunduğunda talebiniz “ERİŞİME HAZIR” olur ve e-posta alırsınız.</li>
        <li>Talebi açıp talep parolanızı girin. İçerik yalnız tarayıcınızda çözülür.</li>
      </ol>
      <h2>Güvenilir kişiler için</h2>
      <ol>
        <li>Kasa sahibinin size verdiği parça kartını güvenli bir yerde saklayın.</li>
        <li>Bir mirasçı talep oluşturduğunda e-posta alırsınız. Portala e-posta kodunuzla girin.</li>
        <li>“Açık talepler” sayfasında kartınızdaki parça kodunu yapıştırın veya kart dosyasını seçin. Parça, talep anahtarıyla tarayıcınızda şifrelenip gönderilir.</li>
      </ol>
      <p className="small muted">Kasa sahibi hayattaysa onay vererek süreci ve tüm talepleri durdurabilir.</p>
    </div>
  );
}
