/** Kasalarım: kasa listesi ve yeni kasa (UC-02). Kasa anahtarı tarayıcıda üretilir, KEK ile sarmalanıp gönderilir. */
import { useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { generateVaultKey, sealText, wrapKey } from '@dm/crypto';
import type { VaultSummary } from '@dm/shared';
import { post } from '../../api';
import { useSession } from '../../session';
import { Field, Notice, Progress, StateBadge, useTask } from '../../ui';
import { useVaults } from '../../vaults';

function readinessHint(v: VaultSummary): string | null {
  if (v.state !== 'TASLAK') return null;
  const missing: string[] = [];
  if (v.assetCount < 1) missing.push('en az bir varlık');
  if (v.activeHeirCount < 1) missing.push('yetkili bir mirasçı');
  if (!v.n || v.deliveredShareCount < v.n) missing.push('tüm parça kartlarının teslimi');
  return missing.length ? `HAZIR olması için: ${missing.join(', ')}.` : null;
}

export function VaultsPage() {
  const { kek } = useSession();
  const { vaults, error, reload } = useVaults();
  const [name, setName] = useState('');
  const [touched, setTouched] = useState(false);
  const task = useTask();
  const nav = useNavigate();

  const create = (e: FormEvent) => {
    e.preventDefault();
    setTouched(true);
    if (!name.trim()) return;
    void task.run(async (step) => {
      step('Kasa anahtarı üretiliyor…', 20);
      const key = await generateVaultKey();
      step('Kasa adı şifreleniyor…', 50);
      const body = { nameEnc: await sealText(name.trim(), key), wrappedKey: await wrapKey(key, kek!) };
      step('Gönderiliyor…', 80);
      const v = await post<VaultSummary>('/vaults', body);
      setName('');
      setTouched(false);
      await reload();
      nav(`/kasalar/${v.id}`);
    });
  };

  return (
    <>
      <h1>Kasalarım</h1>
      <Notice kind="error">{error}</Notice>
      {!vaults && !error && <p role="status">Kasalar yükleniyor…</p>}
      {vaults && vaults.length === 0 && <Notice kind="info">Henüz kasanız yok. Aşağıdan ilk kasanızı oluşturun.</Notice>}
      <div className="grid">
        {vaults?.map((v) => (
          <div className="card" key={v.id}>
            <div className="row">
              <h2 style={{ margin: 0 }}>
                <Link to={`/kasalar/${v.id}`}>{v.name}</Link>
              </h2>
              <span className="spacer" />
              <StateBadge state={v.state} />
            </div>
            <p className="small muted">
              Kısa kimlik <span className="mono">{v.shortId}</span> · Anahtar sürümü {v.keyVersion}
            </p>
            <ul className="small">
              <li>{v.assetCount} varlık</li>
              <li>{v.activeHeirCount} yetkili mirasçı</li>
              <li>{v.n ? `Eşik ${v.k}/${v.n}; ${v.deliveredShareCount} kart teslim edildi` : 'Parçalar henüz oluşturulmadı'}</li>
            </ul>
            {readinessHint(v) && <p className="small">{readinessHint(v)}</p>}
          </div>
        ))}
      </div>
      <div className="card">
        <h2>Yeni kasa</h2>
        <Notice kind="error">{task.error}</Notice>
        <form onSubmit={create} noValidate>
          <Field
            label="Kasa adı"
            required
            maxLength={100}
            value={name}
            onChange={(e) => setName(e.target.value)}
            hint="Ad tarayıcınızda şifrelenir; sunucu göremez."
            error={touched && !name.trim() ? 'Kasa adı boş olamaz.' : null}
          />
          {task.busy && <Progress text={task.busy.text} value={task.busy.value} />}
          <div className="actions">
            <button type="submit" disabled={!!task.busy}>
              Kasa oluştur
            </button>
          </div>
        </form>
      </div>
    </>
  );
}
