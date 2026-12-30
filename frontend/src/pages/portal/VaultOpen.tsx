/**
 * Kasayı aç: ölüm belgesi onaylandıysa yetkili mirasçı başka bir kod veya kart girmeden içeriği görür. Sunucu kasa
 * anahtarını bu aşamada verir; içerik tarayıcıda çözülür.
 */
import { useEffect, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { decryptAsset, importReleasedKey, openText, type AssetPlain } from '@dm/crypto';
import type { HeirPackage } from '@dm/shared';
import { get } from '../../api';
import { LegalNotice, Loading, Notice, PageHeader, Progress, useTask } from '../../ui';
import { ClaimForm, usePortal } from './Heir';
import { VaultContents } from './VaultContents';

export function VaultOpenPage() {
  const { id } = useParams<{ id: string }>();
  const { data, error } = usePortal();
  const [opened, setOpened] = useState<{ name: string; assets: AssetPlain[] } | null>(null);
  const started = useRef<string | null>(null);
  const task = useTask();

  const v = data?.heir.find((x) => x.vaultId === id);
  const direct = !!v && v.openedBy === 'OLUM_BELGESI' && v.grant === 'AKTIF';
  const canOpen = direct && v.releaseReady;

  const open = (vaultId: string) =>
    void task.run(async (step) => {
      step('Kasa açılıyor…', 30);
      const pkg = await get<HeirPackage>(`/portal/vaults/${vaultId}/heir-package`);
      step('Varlıklar çözülüyor…', 70);
      const key = await importReleasedKey(pkg.vaultKey);
      const name = await openText(pkg.nameEnc, key);
      const assets = await Promise.all(pkg.assets.map((a) => decryptAsset(a, key)));
      setOpened({ name, assets });
    });
  useEffect(() => {
    // Her görüntüleme denetim günlüğüne yazılır; sayfa açılışında yalnız bir kez istenir
    if (!canOpen || !id || started.current === id) return;
    started.current = id;
    open(id);
  });

  if (error) return <Notice kind="error">{error}</Notice>;
  if (!data) return <Loading />;
  if (!v || !direct)
    return (
      <Notice kind="warning" title="Bu kasa doğrudan açılamaz">
        Kasa, ölüm belgesi onaylandıktan sonra buradan açılır. <Link to="/portal/kasalar">Kasalarıma dön</Link>
      </Notice>
    );

  return (
    <>
      <PageHeader
        back={
          <Link className="back" to="/portal/kasalar">
            ← Kasalarım
          </Link>
        }
        title="Kasa İçeriği"
        subtitle={`${v.ownerEmail} · Kasa ${v.shortId}`}
      />
      <LegalNotice />
      {opened && <VaultContents name={opened.name} assets={opened.assets} />}
      {task.busy && <Progress text={task.busy.text} value={task.busy.value} />}
      {task.error && (
        <>
          <Notice kind="error">{task.error}</Notice>
          <button type="button" onClick={() => open(v.vaultId)}>
            Yeniden dene
          </button>
        </>
      )}
      {!v.releaseReady &&
        (v.claim ? (
          <Notice kind="info">
            Güvenilir kişilerden parça istemişsin. <Link to={`/portal/talep/${v.claim.id}`}>Talebi aç</Link>
          </Notice>
        ) : (
          <>
            <Notice kind="info" title="Bu kasa doğrudan açılamıyor">
              Kasa eski bir sürümde oluşturulmuş. İçeriğe güvenilir kişilerin anahtar parçalarıyla ulaşabilirsin: talep oluşturduğunda onlara e-posta gider.
            </Notice>
            <ClaimForm v={v} />
          </>
        ))}
    </>
  );
}
