/**
 * Talep durumu ve içerik görüntüleme (UC-10). Paket yalnız BR-07 koşulları sağlanınca gelir; çözme tarayıcıda yapılır:
 * talep parolası → özel anahtar → parçalar → taahhüt denetimi (FR-4.9.4) → Shamir birleştirme → AES-GCM doğrulama.
 */
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Link, useParams } from 'react-router-dom';
import { combineShares, commitShare, CryptoError, decryptAsset, decryptShare, openText, unwrapPrivateKey, type AssetPlain } from '@dm/crypto';
import type { ClaimDto, ClaimPackage } from '@dm/shared';
import { get, post, errorText } from '../../api';
import { AssetView } from '../../assets';
import { Field, LegalNotice, Notice, Progress, StateBadge, useTask } from '../../ui';

export function ClaimViewPage() {
  const { id } = useParams<{ id: string }>();
  const [claim, setClaim] = useState<ClaimDto | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [password, setPassword] = useState('');
  const [opened, setOpened] = useState<{ name: string; assets: AssetPlain[] } | null>(null);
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
    void task.run(async (step) => {
      step('Şifreli paket alınıyor…', 10);
      const pkg = await get<ClaimPackage>(`/claims/${id}/package`);
      step('Talep parolasıyla özel anahtar açılıyor…', 30);
      let priv: CryptoKey;
      try {
        priv = await unwrapPrivateKey(pkg.wrappedPrivateKey, password);
      } catch {
        throw new CryptoError('PAROLA_HATALI', 'Talep parolası hatalı. Talebi oluştururken belirlediğiniz parolayı girin.');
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
          setWarn(`${bad.length} parça doğrulanamadı ve dışlandı. Yeterli parça kalmadı (${good.length}/${pkg.k}); yeni parçalar sunulunca e-posta alacaksınız.`);
          return;
        }
        setWarn(`${bad.length} parça doğrulanamadı ve dışlandı; kalan parçalar yeterli.`);
      }
      step('Kasa anahtarı yeniden oluşturuluyor…', 75);
      const key = await combineShares(good);
      step('Varlıklar çözülüyor…', 90);
      let name: string;
      try {
        name = await openText(pkg.nameEnc, key);
      } catch {
        throw new CryptoError('COZME_BASARISIZ', 'Kasa içeriği doğrulanamadı. Parçalar bu kasaya ait değil olabilir.');
      }
      const assets = await Promise.all(pkg.assets.map((a) => decryptAsset(a, key)));
      setPassword('');
      setOpened({ name, assets });
    });
  };

  if (err) return <Notice kind="error">{err}</Notice>;
  if (!claim) return <p role="status">Yükleniyor…</p>;

  return (
    <>
      <p className="small">
        <Link to="/portal/kasalar">← Kasalarım</Link>
      </p>
      <h1>
        Talep · <span className="mono">{claim.shortId}</span>
      </h1>
      <LegalNotice />
      <div className="card">
        <p>
          Durum: <StateBadge state={claim.state} /> · Sunulan geçerli parça: <strong>{claim.count}</strong> / {claim.k}
        </p>
        {claim.state === 'PARCA_BEKLIYOR' && <p className="muted">Güvenilir kişilerin parça sunması bekleniyor. Yeterli parça toplanınca e-posta alacaksınız.</p>}
        {claim.state === 'IPTAL' && <Notice kind="warning">Bu talep iptal edildi. Kasa sahibi onay vermiş olabilir.</Notice>}
        <button type="button" className="secondary" onClick={() => void load()}>
          Durumu yenile
        </button>
      </div>
      <Notice kind="warning">{warn}</Notice>
      {claim.state === 'ERISIME_HAZIR' && !opened && (
        <div className="card">
          <h2>İçeriği görüntüle</h2>
          <Notice kind="error">{task.error}</Notice>
          <form onSubmit={open}>
            <Field label="Talep parolası" type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} />
            {task.busy && <Progress text={task.busy.text} value={task.busy.value} />}
            <div className="actions">
              <button type="submit" disabled={!!task.busy || !password}>
                Tarayıcımda çöz ve göster
              </button>
            </div>
          </form>
        </div>
      )}
      {opened && (
        <div className="card">
          <h2>{opened.name}</h2>
          <Notice kind="info">İçerik yalnız bu sekmede çözüldü; sayfayı kapattığınızda bellekten silinir.</Notice>
          {opened.assets.length === 0 && <p className="muted">Kasada varlık yok.</p>}
          {opened.assets.map((a, i) => (
            <AssetView key={i} asset={a} />
          ))}
        </div>
      )}
    </>
  );
}
