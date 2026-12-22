/** Talep durumu (Figma 08, UC-10): toplanan parça sayısı, eşik ilerlemesi ve içerik düğmesi. */
import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import type { ClaimDto } from '@dm/shared';
import { get, errorText } from '../../api';
import { Badge, LegalNotice, Loading, Notice, PageHeader, StateBadge } from '../../ui';
import { TrusteeContacts, usePortal } from './Heir';

export function ClaimStatusPage() {
  const { id } = useParams<{ id: string }>();
  const nav = useNavigate();
  const { data } = usePortal();
  const [claim, setClaim] = useState<ClaimDto | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async () => {
    setRefreshing(true);
    try {
      setClaim(await get<ClaimDto>(`/claims/${id}`));
      setErr(null);
    } catch (e) {
      setErr(errorText(e));
    } finally {
      setRefreshing(false);
    }
  }, [id]);
  useEffect(() => {
    void load();
  }, [load]);

  if (err) return <Notice kind="error">{err}</Notice>;
  if (!claim) return <Loading />;

  const vault = data?.heir.find((v) => v.vaultId === claim.vaultId);
  const owner = vault?.ownerEmail;
  const count = Math.min(claim.count, claim.k);
  const remaining = Math.max(0, claim.k - claim.count);
  const ready = claim.state === 'ERISIME_HAZIR';
  const cancelled = claim.state === 'IPTAL';

  return (
    <>
      <PageHeader
        back={
          <Link className="back" to="/portal/talepler">
            ← Taleplerim
          </Link>
        }
        title="Talep Durumu"
        subtitle={owner ? `${owner} kasası` : `Kasa ${claim.shortId}`}
        side={<StateBadge state={claim.state} />}
      />
      <LegalNotice />
      {cancelled && (
        <Notice kind="warning" title="Talep iptal edildi">
          Kasa sahibi yaşam kanıtı vermiş olabilir. Kasa yeniden talebe açılırsa e-posta ile bilgilendirilirsin.
        </Notice>
      )}

      <section className="card" aria-labelledby="ilerleme">
        <div className="big-count ok" id="ilerleme">
          <strong>{claim.count}</strong>
          <span>/ {claim.k} parça</span>
        </div>
        <p style={{ margin: '0.6rem 0 1.6rem', fontSize: '1.05rem' }}>
          {ready
            ? 'Eşik sağlandı; kasa içeriğini görüntüleyebilirsin.'
            : cancelled
              ? 'Bu talep artık geçerli değil.'
              : `Kasa açılması için ${remaining} parça daha gerekiyor.`}
        </p>
        <div
          className="bar"
          role="progressbar"
          aria-label="Toplanan parça"
          aria-valuemin={0}
          aria-valuemax={claim.k}
          aria-valuenow={count}
          aria-valuetext={`${claim.count} / ${claim.k} parça`}
        >
          <div style={{ width: `${(count / claim.k) * 100}%` }} />
        </div>
      </section>

      <section className="card" aria-labelledby="parcalar">
        <div className="card-head">
          <h2 id="parcalar">Parçalar</h2>
          <button type="button" className="link" onClick={() => void load()} disabled={refreshing}>
            {refreshing ? 'Yenileniyor…' : 'Durumu yenile'}
          </button>
        </div>
        <ul className="list">
          {Array.from({ length: count }, (_, i) => (
            <li className="list-row" key={i}>
              <div className="main">
                <div className="title">{i + 1}. parça</div>
                <div className="sub">Güvenilir kişi tarafından sunuldu ve kaydedildi</div>
              </div>
              <div className="side">
                <Badge tone="ok">Sunuldu</Badge>
              </div>
            </li>
          ))}
          {remaining > 0 && (
            <li className="list-row">
              <div className="main">
                <div className="title">
                  {remaining === 1 ? `${claim.count + 1}. parça` : `${claim.count + 1}.–${claim.k}. parçalar`}
                </div>
                <div className="sub">Güvenilir kişilerin sunması bekleniyor</div>
              </div>
              <div className="side">
                <Badge tone="neutral">{cancelled ? 'İptal' : 'Bekleniyor'}</Badge>
              </div>
            </li>
          )}
        </ul>
      </section>

      {vault && claim.state === 'PARCA_BEKLIYOR' && <TrusteeContacts v={vault} />}

      <div className="actions" style={{ marginTop: '-0.4rem' }}>
        <button type="button" disabled={!ready} onClick={() => nav(`/portal/talep/${claim.id}/icerik`)}>
          Kasa İçeriğini Görüntüle
        </button>
        {!ready && <span className="muted">Eşik sağlanınca açılır.</span>}
      </div>
    </>
  );
}
