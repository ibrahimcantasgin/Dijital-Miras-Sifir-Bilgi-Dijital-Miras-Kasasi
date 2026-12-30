/** Tarayıcıda çözülmüş kasa içeriği. Belgeyle açılan ve parçalarla açılan kasada ortaktır. */
import { useState } from 'react';
import type { AssetPlain } from '@dm/crypto';
import { AssetView, downloadAssetFile, TYPE_META } from '../../assets';

export function VaultContents({ name, assets }: { name: string; assets: AssetPlain[] }) {
  const [openIdx, setOpenIdx] = useState<number | null>(null);
  return (
    <>
      <section className="card" aria-labelledby="cozulen">
        <h2 id="cozulen">Varlıklar · {name}</h2>
        {assets.length === 0 && <p className="muted">Kasada varlık yok.</p>}
        <ul className="list">
          {assets.map((a, i) => (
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
  );
}
