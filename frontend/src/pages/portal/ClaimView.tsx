/**
 * Kasa içeriği (Figma 10, UC-10). Paket yalnız BR-07 koşulları sağlanınca gelir; çözme tarayıcıda yapılır:
 * talep parolası → özel anahtar → parçalar → taahhüt denetimi (FR-4.9.4) → Shamir birleştirme → AES-GCM doğrulama.
 */
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Link, useParams } from 'react-router-dom';
import { combineShares, commitShare, CryptoError, decryptAsset, decryptShare, openText, unwrapPrivateKey, type AssetPlain } from '@dm/crypto';
import type { ClaimDto, ClaimPackage } from '@dm/shared';
import { get, post, errorText } from '../../api';
import { AssetView, downloadAssetFile, TYPE_META } from '../../assets';
import { Field, LegalNotice, Loading, Notice, PageHeader, Progress, StateBadge, useTask } from '../../ui';
import { usePortal } from './Heir';

export function ClaimViewPage() {
  const { id } = useParams<{ id: string }>();
  const { data } = usePortal();
  const [claim, setClaim] = useState<ClaimDto | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [password, setPassword] = useState('');
  const [pwErr, setPwErr] = useState<string | null>(null);
  const [opened, setOpened] = useState<{ name: string; assets: AssetPlain[]; verified: number } | null>(null);
  const [openIdx, setOpenIdx] = useState<number | null>(null);
  const [warn, setWarn] = useState<string | null>(null);
  const task = useTask();

  const load = useCallback(async () => {
    try {
      setClaim(await get<ClaimDto>(`/claims/${id}`));
    } catch (e) {
      setErr(errorText(e));
    }
  }, [id]);
  useEffect(() => {
    void load();
  }, [load]);

  const open = (e: FormEvent) => {
    e.preventDefault();
    setWarn(null);
    setPwErr(null);
    void task.run(async (step) => {
      step('Şifreli paket alınıyor…', 10);
      const pkg = await get<ClaimPackage>(`/claims/${id}/package`);
      step('Talep parolasıyla özel anahtar açılıyor…', 30);
      let priv: CryptoKey;
      try {
        priv = await unwrapPrivateKey(pkg.wrappedPrivateKey, password);
      } catch {
        // AK-04: alan hatası alanın altında
        setPwErr('Parola hatalı. Talebi oluştururken belirlediğin talep parolasını gir.');
        return;
      }
      step('Parçalar çözülüp doğrulanıyor…', 55);
      const good: string[] = [];
      const bad: number[] = [];
      for (const s of pkg.submissions) {
        try {
          const value = await decryptShare(s.encryptedShare, priv);
          if ((await commitShare(value)) === s.commitment) good.push(value);
          else bad.push(s.index);
        } catch {
          bad.push(s.index);
        }
      }
      if (bad.length) {
        // FR-4.9.6: taahhüdü tutmayan parçalar dışlanır; sayı K'nın altına düşerse talep PARÇA BEKLİYOR olur
        const c = await post<ClaimDto>(`/claims/${id}/excluded`, { indices: bad });
        setClaim(c);
        if (good.length < pkg.k) {
          setWarn(`${bad.length} parça doğrulanamadı ve dışlandı. Yeterli parça kalmadı (${good.length}/${pkg.k}); yeni parçalar sunulunca e-posta alacaksın.`);
          return;
        }
        setWarn(`${bad.length} parça doğrulanamadı ve dışlandı; kalan parçalar yeterli.`);
      }
      step('Parçalar birleştiriliyor…', 75);
      const key = await combineShares(good);
      step('Varlıklar çözülüyor…', 90);
      let name: string;
      try {
        name = await openText(pkg.nameEnc, key);
      } catch {
        throw new CryptoError('COZME_BASARISIZ', 'Kasa içeriği doğrulanamadı. Parçalar bu kasaya ait olmayabilir.');
      }
      const assets = await Promise.all(pkg.assets.map((a) => decryptAsset(a, key)));
      setPassword('');
      setOpened({ name, assets, verified: good.length });
    });
  };

  if (err) return <Notice kind="error">{err}</Notice>;
  if (!claim) return <Loading />;
  const owner = data?.heir.find((v) => v.vaultId === claim.vaultId)?.ownerEmail;
  const ready = claim.state === 'ERISIME_HAZIR';

  return (
    <>
      <PageHeader
        back={
          <Link className="back" to={`/portal/talep/${claim.id}`}>
            ← Talep durumu
          </Link>
        }
        title="Kasa İçeriği"
        subtitle={owner ? `${owner} kasası` : `Kasa ${claim.shortId}`}
        side={<StateBadge state={claim.state} />}
      />
      <LegalNotice />
      {!ready && !opened && (
        <Notice kind="warning" title="İçerik henüz açılamaz">
          Talep {claim.count}/{claim.k} parçada. Eşik sağlanınca e-posta alacaksın. <Link to={`/portal/talep/${claim.id}`}>Talep durumuna dön</Link>
        </Notice>
      )}
      <Notice kind="warning">{warn}</Notice>

      {ready && !opened && (
        <section className="card" aria-labelledby="kasayi-ac">
          <h2 id="kasayi-ac" style={{ marginBottom: '0.8rem' }}>
            Kasayı aç
          </h2>
          <Notice kind="error" compact>
            {task.error}
          </Notice>
          <form onSubmit={open} noValidate className="inline-form" style={{ gridTemplateColumns: 'minmax(0, 1.7fr) minmax(0, 0.8fr) minmax(0, 0.7fr)' }}>
            <Field
              label="Talep parolası"
              type="password"
              autoComplete="current-password"
              required
              value={password}
              onChange={(e) => {
                setPassword(e.target.value);
                setPwErr(null);
              }}
              error={pwErr}
            />
            <div className="btn-cell">
              <button type="submit" className="block" disabled={!!task.busy || !password}>
                Birleştir ve Çöz
              </button>
            </div>
          </form>
          {task.busy && <Progress text={task.busy.text} value={task.busy.value} />}
        </section>
      )}

      {opened && (
        <>
          <Notice kind="success">
            {opened.verified} parça doğrulandı, {opened.assets.length} varlık çözüldü.
          </Notice>
          <section className="card" aria-labelledby="cozulen">
            <h2 id="cozulen">Varlıklar · {opened.name}</h2>
            {opened.assets.length === 0 && <p className="muted">Kasada varlık yok.</p>}
            <ul className="list">
              {opened.assets.map((a, i) => (
                <li key={i}>
                  <div className="list-row">
                    <div className="main">
                      <div className="title">{a.title}</div>
                      <div className="sub">{TYPE_META[a.type] ?? a.type}</div>
                    </div>
                    <div className="side">
                      {a.file ? (
                        <button type="button" className="link" onClick={() => downloadAssetFile(a)}>
                          İndir
                        </button>
                      ) : null}
                      {(!a.file || Object.keys(a.fields).length > 0) && (
                        <button type="button" className="link" aria-expanded={openIdx === i} onClick={() => setOpenIdx(openIdx === i ? null : i)}>
                          {openIdx === i ? 'Kapat' : 'Aç'}
                        </button>
                      )}
                    </div>
                  </div>
                  {openIdx === i && (
                    <div className="list-detail">
                      <AssetView asset={a} />
                    </div>
                  )}
                </li>
              ))}
            </ul>
          </section>
          <p className="footnote">Çözülen içerik yalnızca bu sekmede tutulur; sayfayı kapattığında bellekten silinir.</p>
        </>
      )}
    </>
  );
}

