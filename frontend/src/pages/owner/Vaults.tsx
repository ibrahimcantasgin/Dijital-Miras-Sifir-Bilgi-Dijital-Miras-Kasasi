/**
 * Kasalarım (UC-02): kasa kartları ve yeni kasa. Tek kasa varsa doğrudan kasa paneline (Figma 01) gidilir.
 * Kasa anahtarı tarayıcıda üretilir, KEK ile sarmalanıp gönderilir. Belge yolu için bir kopyası da sistemin açılış
 * anahtarıyla şifrelenir.
 */
import { useState, type FormEvent } from 'react';
import { Link, Navigate, useLocation, useNavigate } from 'react-router-dom';
import { generateVaultKey, sealText, wrapKey } from '@dm/crypto';
import type { VaultSummary } from '@dm/shared';
import { post } from '../../api';
import { useSession } from '../../session';
import { Field, Loading, Notice, PageHeader, Progress, StateBadge, useTask } from '../../ui';
import { missingForReady, releaseCopy, selectVault, useVaults } from '../../vaults';

export function VaultsPage() {
  const { kek } = useSession();
  const { vaults, error, reload } = useVaults();
  const [name, setName] = useState('');
  const [touched, setTouched] = useState(false);
  const task = useTask();
  const nav = useNavigate();
  const location = useLocation();
  const showAll = new URLSearchParams(location.search).has('tumu');

  const create = (e: FormEvent) => {
    e.preventDefault();
    setTouched(true);
    if (!name.trim()) return;
    void task.run(async (step) => {
      step('Kasa anahtarı üretiliyor…', 20);
      const key = await generateVaultKey();
      step('Kasa adı şifreleniyor…', 50);
      const body = { nameEnc: await sealText(name.trim(), key), wrappedKey: await wrapKey(key, kek!), releaseKey: await releaseCopy(key) };
      step('Gönderiliyor…', 80);
      const v = await post<VaultSummary>('/vaults', body);
      setName('');
      setTouched(false);
      await reload();
      selectVault(v.id);
      nav(`/kasalar/${v.id}`);
    });
  };

  if (vaults && vaults.length === 1 && !showAll) return <Navigate to={`/kasalar/${vaults[0].id}`} replace />;

  return (
    <>
      <PageHeader title="Kasalarım" subtitle="Varlıkların ve kasa adın tarayıcıda şifrelenir." />
      <Notice kind="error">{error}</Notice>
      {!vaults && !error && <Loading>Kasalar yükleniyor…</Loading>}
      {vaults && vaults.length === 0 && (
        <Notice kind="info" title="Henüz kasan yok">
          Aşağıdan ilk kasanı oluştur; ardından varlık, mirasçı ve güvenilir kişi ekleyebilirsin.
        </Notice>
      )}
      {vaults && vaults.length > 0 && (
        <div className="vault-grid">
          {vaults.map((v) => {
            const missing = missingForReady(v);
            return (
              <Link className="card vault-card" key={v.id} to={`/kasalar/${v.id}`} onClick={() => selectVault(v.id)}>
                <div className="row">
                  <h2>{v.name}</h2>
                  <span className="spacer" />
                  <StateBadge state={v.state} />
                </div>
                <div className="meta">
                  <span>
                    {v.assetCount} varlık · {v.activeHeirCount} yetkili mirasçı
                  </span>
                  <span>{v.n ? `Eşik ${v.k}/${v.n} · ${v.deliveredShareCount} kart teslim edildi` : 'Parçalar henüz oluşturulmadı'}</span>
                  {missing.length > 0 && <span className="warn-text">Eksik: {missing.join(', ')}</span>}
                </div>
              </Link>
            );
          })}
        </div>
      )}
      <div className="card">
        <h2>Yeni kasa</h2>
        <Notice kind="error" compact>
          {task.error}
        </Notice>
        <form onSubmit={create} noValidate>
          <Field
            label="Kasa adı"
            required
            maxLength={100}
            placeholder="ör. Aile Kasası"
            value={name}
            onChange={(e) => setName(e.target.value)}
            hint="Ad tarayıcında şifrelenir."
            error={touched && !name.trim() ? 'Kasa adı boş olamaz.' : null}
          />
          {task.busy && <Progress text={task.busy.text} value={task.busy.value} />}
          <div className="actions">
            <button type="submit" disabled={!!task.busy}>
              + Kasa Oluştur
            </button>
          </div>
        </form>
      </div>
    </>
  );
}
