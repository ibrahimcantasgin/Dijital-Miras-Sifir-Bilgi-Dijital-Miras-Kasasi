/** Kasa paneli (Figma 01, UC-03): durum, hazırlık uyarısı, özet sayılar ve varlık listesi. */
import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { decryptAsset, type AssetPlain } from '@dm/crypto';
import { get } from '../../api';
import { AssetView, downloadAssetFile, TYPE_META } from '../../assets';
import { formatDay } from '../../format';
import { IconCheck } from '../../icons';
import { Badge, Loading, Notice, PageHeader, Stat, StateBadge } from '../../ui';
import { LOCKED, lockedMessage, readinessChecklist, selectVault, useVault } from '../../vaults';
import type { AssetDto } from '@dm/shared';

interface Row {
  id: string;
  createdAt: string;
  plain: AssetPlain | null;
}

export function VaultDetailPage() {
  const { id } = useParams<{ id: string }>();
  const { vault, error } = useVault(id);
  const [assets, setAssets] = useState<Row[] | null>(null);
  const [open, setOpen] = useState<string | null>(null);

  useEffect(() => {
    if (id) selectVault(id);
  }, [id]);

  useEffect(() => {
    if (!vault) return;
    (async () => {
      const list = await get<AssetDto[]>(`/vaults/${vault.id}/assets`);
      setAssets(
        await Promise.all(
          list.map(async (a) => {
            try {
              return { id: a.id, createdAt: a.createdAt, plain: await decryptAsset(a, vault.key) };
            } catch {
              return { id: a.id, createdAt: a.createdAt, plain: null };
            }
          }),
        ),
      );
    })().catch(() => setAssets([]));
  }, [vault]);

  if (error) return <Notice kind="error">{error}</Notice>;
  if (!vault) return <Loading>Kasa yükleniyor…</Loading>;

  const locked = LOCKED.includes(vault.state);

  return (
    <>
      <PageHeader
        back={
          <Link className="back" to="/kasalar?tumu">
            ← Tüm kasalar
          </Link>
        }
        title={vault.name}
        subtitle="Varlıkların tarayıcıda şifrelenir."
        side={<StateBadge state={vault.state} />}
      />

      {vault.state === 'TASLAK' && (
        <section className="card" aria-labelledby="hazirlik">
          <h2 id="hazirlik">Kasa henüz hazır değil</h2>
          <p className="card-sub">Aşağıdakilerin hepsi tamamlanınca kasa HAZIR olur ve süre dolunca güvenilir kişilerle açılabilir.</p>
          <ul className="list">
            {readinessChecklist(vault).map((c) => (
              <li className="list-row" key={c.text}>
                <span className={`check-circle small${c.ok ? '' : ' off'}`} aria-hidden="true">
                  <IconCheck />
                </span>
                <div className="main">
                  <div className="title">
                    {c.text}
                    <span className="sr-only">{c.ok ? ': tamam' : ': eksik'}</span>
                  </div>
                </div>
                <div className="side">{c.ok ? <Badge tone="ok">Tamam</Badge> : <Link to={c.to}>{c.action}</Link>}</div>
              </li>
            ))}
          </ul>
        </section>
      )}
      {locked && <Notice kind="warning" title="Kasa kilitli">{lockedMessage}</Notice>}

      <div className="stats">
        <Stat value={vault.assetCount} label="Varlık" />
        <Stat value={vault.activeHeirCount} label="Yetkili mirasçı" />
        <Stat value={`${vault.deliveredShareCount} / ${vault.n ?? 0}`} label="Dağıtılan parça" />
      </div>

      <section className="card" aria-labelledby="varliklar">
        <div className="card-head">
          <h2 id="varliklar">Varlıklar</h2>
          {!locked && (
            <Link className="btn" to={`/kasalar/${vault.id}/varlik-ekle`}>
              + Varlık Ekle
            </Link>
          )}
        </div>
        {!assets && <Loading>Varlıklar çözülüyor…</Loading>}
        {assets?.length === 0 && <p className="muted">Bu kasada henüz varlık yok. “Varlık Ekle” ile ilk varlığını şifreleyerek kaydet.</p>}
        <ul className="list">
          {assets?.map((a) =>
            a.plain ? (
              <li key={a.id}>
                <div className="list-row">
                  <div className="main">
                    <div className="title">{a.plain.title}</div>
                    <div className="sub">
                      {TYPE_META[a.plain.type] ?? a.plain.type} · {formatDay(a.createdAt)}
                    </div>
                  </div>
                  <div className="side">
                    {a.plain.file && (
                      <button type="button" className="link" onClick={() => downloadAssetFile(a.plain!)}>
                        İndir
                      </button>
                    )}
                    <button type="button" className="link" aria-expanded={open === a.id} onClick={() => setOpen(open === a.id ? null : a.id)}>
                      {open === a.id ? 'Gizle' : 'Görüntüle'}
                    </button>
                  </div>
                </div>
                {open === a.id && (
                  <div className="list-detail">
                    <AssetView asset={a.plain} />
                  </div>
                )}
              </li>
            ) : (
              <li key={a.id} className="list-row">
                <div className="main">
                  <div className="title danger-text">Çözülemeyen varlık</div>
                  <div className="sub">Bütünlük doğrulaması başarısız · {formatDay(a.createdAt)}</div>
                </div>
              </li>
            ),
          )}
        </ul>
      </section>
    </>
  );
}
