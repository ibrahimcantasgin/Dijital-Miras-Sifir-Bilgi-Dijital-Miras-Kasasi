/**
 * Güvenilir kişiler, K/N eşiği ve parça dağıtımı (UC-06, Şekil 3.3).
 * Kasa anahtarı tarayıcıda N parçaya bölünür; sunucuya yalnız taahhüt özetleri gider. Parça değerleri yalnız bu
 * sayfanın belleğindedir; kart indirilmeden sayfa kapanırsa kaybolur (A3) ve yeniden oluşturmak gerekir.
 */
import { useEffect, useState } from 'react';
import {
  commitShare,
  decryptAsset,
  encodeShareCard,
  encryptAsset,
  generateVaultKey,
  sealText,
  splitKey,
  wrapKey,
  type Share,
} from '@dm/crypto';
import { isValidThreshold, K_MIN, N_MAX, normalizeEmail, type AssetDto, type VaultDetail } from '@dm/shared';
import { get, post, put } from '../../api';
import { withPossessive } from '../../tr';
import { useSession } from '../../session';
import { downloadBlob, Field, Notice, Progress, StateBadge, useConfirm, useTask } from '../../ui';
import { LOCKED, lockedMessage, openName, useVault, useVaults, type OpenVault } from '../../vaults';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

interface Row {
  name: string;
  email: string;
}

/** Bellekteki kartlar: indeks → parça değeri */
type Cards = { version: number; shares: Share[] } | null;

function VaultTrustees({ summary }: { summary: OpenVault }) {
  const { kek, forgetVaultKey } = useSession();
  const { vault, reload } = useVault(summary.id);
  const [names, setNames] = useState<Record<number, string>>({});
  const [rows, setRows] = useState<Row[]>([
    { name: '', email: '' },
    { name: '', email: '' },
    { name: '', email: '' },
  ]);
  const [k, setK] = useState(2);
  const [touched, setTouched] = useState(false);
  const [cards, setCards] = useState<Cards>(null);
  const [editing, setEditing] = useState(false);
  const task = useTask();
  const { ask, dialog } = useConfirm();

  useEffect(() => {
    if (!vault) return;
    (async () => {
      const out: Record<number, string> = {};
      for (const s of vault.shares) out[s.index] = await openName(s.trusteeNameEnc, vault.key);
      setNames(out);
    })();
  }, [vault]);

  // A3: teslim edilmemiş kart varken sayfadan çıkışta uyar
  const undelivered = !!cards && !!vault && vault.shares.some((s) => s.keyVersion === cards.version && s.state === 'DAGITIM_BEKLIYOR');
  useEffect(() => {
    if (!undelivered) return;
    const h = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', h);
    return () => window.removeEventListener('beforeunload', h);
  }, [undelivered]);

  if (!vault) return <p role="status">Yükleniyor…</p>;
  const locked = LOCKED.includes(vault.state);
  const current = vault.shares.filter((s) => s.keyVersion === vault.keyVersion && s.state !== 'GECERSIZ');
  const hasShares = current.length > 0;
  const n = rows.length;
  const rowErr = rows.map((r) => ({
    name: !r.name.trim() ? 'Ad boş olamaz.' : null,
    email: !EMAIL_RE.test(r.email) ? 'Geçerli bir e-posta adresi girin.' : rows.filter((x) => normalizeEmail(x.email) === normalizeEmail(r.email)).length > 1 ? 'Her kişi farklı e-posta adresine sahip olmalı.' : null,
  }));
  const kErr = !isValidThreshold(k, n) ? (k > n ? `K, N’den büyük olamaz (N = ${n}).` : `K en az ${K_MIN}, N en fazla ${N_MAX} olmalıdır.`) : null;
  const formValid = !kErr && rowErr.every((e) => !e.name && !e.email);

  const trusteeInputs = async (shares: Share[], key: CryptoKey) =>
    Promise.all(
      shares.map(async (s, i) => ({
        index: s.index,
        email: normalizeEmail(rows[i].email),
        nameEnc: await sealText(rows[i].name.trim(), key),
        commitment: await commitShare(s),
      })),
    );

  const distribute = () =>
    task.run(async (step) => {
      step('Kasa anahtarı parçalara bölünüyor…', 30);
      const shares = await splitKey(vault.key, k, n);
      step('Taahhüt özetleri hesaplanıyor…', 60);
      const trustees = await trusteeInputs(shares, vault.key);
      step('Yalnız özetler gönderiliyor…', 85);
      await post<VaultDetail>(`/vaults/${vault.id}/shares`, { keyVersion: vault.keyVersion, k, trustees });
      setCards({ version: vault.keyVersion, shares });
      setEditing(false);
      await reload();
    });

  // A2: yeniden dağıtım. Yeni anahtar, tüm varlıklar ve adlar yeniden şifrelenir; eski parçalar GEÇERSİZ olur.
  const rekey = () =>
    task.run(async (step) => {
      step('Varlıklar eski anahtarla çözülüyor…', 10);
      const assets = await get<AssetDto[]>(`/vaults/${vault.id}/assets`);
      const plain = await Promise.all(assets.map(async (a) => ({ id: a.id, p: await decryptAsset(a, vault.key) })));
      step('Yeni kasa anahtarı üretiliyor…', 30);
      const newKey = await generateVaultKey();
      step('Varlıklar yeni anahtarla şifreleniyor…', 45);
      const reAssets = await Promise.all(plain.map(async (a) => ({ id: a.id, ...(await encryptAsset(a.p, newKey)) })));
      const heirs = await Promise.all(vault.heirs.map(async (h) => ({ id: h.id, nameEnc: await sealText(await openName(h.nameEnc, vault.key, ''), newKey) })));
      step('Yeni parçalar oluşturuluyor…', 65);
      const shares = await splitKey(newKey, k, n);
      const trustees = await trusteeInputs(shares, newKey);
      step('Tek işlemde gönderiliyor…', 85);
      await put<VaultDetail>(`/vaults/${vault.id}/rekey`, {
        newKeyVersion: vault.keyVersion + 1,
        wrappedKey: await wrapKey(newKey, kek!),
        nameEnc: await sealText(vault.name, newKey),
        k,
        assets: reAssets,
        heirs,
        trustees,
      });
      forgetVaultKey(vault.id);
      setCards({ version: vault.keyVersion + 1, shares });
      setEditing(false);
      await reload();
    });

  const submit = () => {
    setTouched(true);
    if (!formValid) return;
    ask({
      title: hasShares ? 'Parçaları yeniden oluştur' : 'Parçaları oluştur',
      body: hasShares ? (
        <>
          <p>Yeni bir kasa anahtarı üretilecek ve tüm varlıklar yeniden şifrelenecek. Eski kartların tümü GEÇERSİZ olur.</p>
          <p>Yeni kartları indirip kişilere teslim edene kadar kasa TASLAK kalır.</p>
        </>
      ) : (
        <p>
          Anahtar {n} parçaya bölünecek; kasayı açmak için en az {k} parça gerekecek. Kartları indirip her kişiye kendiniz ileteceksiniz.
        </p>
      ),
      confirmText: hasShares ? 'Yeniden oluştur' : 'Parçaları oluştur',
      danger: hasShares,
      action: () => void (hasShares ? rekey() : distribute()),
    });
  };

  const download = (s: Share) => {
    downloadBlob(
      `dijital-miras-kart-${vault.shortId}-s${cards!.version}-p${s.index}.txt`,
      encodeShareCard({ vaultShortId: vault.shortId, version: cards!.version, index: s.index, share: s.value }),
    );
  };

  const markDelivered = (index: number) =>
    task.run(async () => {
      await post(`/vaults/${vault.id}/shares/${index}/delivered`);
      await reload();
    });

  return (
    <section className="card" id={vault.id}>
      <div className="row">
        <h2 style={{ margin: 0 }}>{vault.name}</h2>
        <StateBadge state={vault.state} />
      </div>
      {locked && <Notice kind="warning">{lockedMessage}</Notice>}
      <Notice kind="error">{task.error}</Notice>
      {hasShares && (
        <>
          <p>
            Eşik <strong>{vault.k}/{vault.n}</strong>: {vault.n} kişiden en az {withPossessive(vault.k ?? 0)} olmadan kasa açılamaz. Anahtar sürümü {vault.keyVersion}.
          </p>
          {undelivered && (
            <Notice kind="warning">
              Kartlar yalnız bu sayfanın belleğinde. Her kartı indirip kişisine iletin ve “Teslim edildi” işaretleyin. Sayfayı kapatırsanız kartlar silinir ve
              parçaları yeniden oluşturmanız gerekir.
            </Notice>
          )}
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>İndeks</th>
                  <th>Kişi</th>
                  <th>Durum</th>
                  <th>
                    <span className="sr-only">İşlem</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {current.map((s) => {
                  const card = cards?.version === s.keyVersion ? cards.shares.find((x) => x.index === s.index) : undefined;
                  return (
                    <tr key={s.index}>
                      <td>{s.index}</td>
                      <td>
                        {names[s.index] ?? '…'}
                        <br />
                        <span className="small muted" style={{ overflowWrap: 'anywhere' }}>
                          {s.trusteeEmail}
                        </span>
                      </td>
                      <td>
                        <StateBadge state={s.state} />
                      </td>
                      <td>
                        <div className="row">
                          {card && (
                            <button type="button" className="secondary" onClick={() => download(card)}>
                              Kartı indir
                            </button>
                          )}
                          {s.state === 'DAGITIM_BEKLIYOR' && (
                            <button type="button" onClick={() => void markDelivered(s.index)} disabled={!!task.busy}>
                              Teslim edildi
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {!cards && current.some((s) => s.state === 'DAGITIM_BEKLIYOR') && (
            <Notice kind="warning">Dağıtım tamamlanmadı; kartlar bu oturumda yok. Teslim edilmemiş kartlar için parçaları yeniden oluşturun.</Notice>
          )}
          {!locked && !editing && (
            <div className="actions">
              <button
                type="button"
                className="secondary"
                onClick={() => {
                  setRows(current.map((s) => ({ name: names[s.index] ?? '', email: s.trusteeEmail })));
                  setK(vault.k ?? 2);
                  setEditing(true);
                }}
              >
                Parçaları yeniden oluştur…
              </button>
            </div>
          )}
        </>
      )}

      {!locked && (!hasShares || editing) && (
        <div style={{ marginTop: '1rem' }}>
          <h3>{hasShares ? 'Yeni dağıtım' : 'Güvenilir kişiler ve eşik'}</h3>
          {rows.map((r, i) => (
            <fieldset key={i} className="card" style={{ padding: '0.75rem' }}>
              <legend>Güvenilir kişi {i + 1}</legend>
              <Field
                label="Ad soyad"
                required
                value={r.name}
                onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))}
                error={touched ? rowErr[i].name : null}
              />
              <Field
                label="E-posta"
                type="email"
                required
                value={r.email}
                onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, email: e.target.value } : x)))}
                error={touched ? rowErr[i].email : null}
              />
              {rows.length > 2 && (
                <button type="button" className="link" onClick={() => setRows(rows.filter((_, j) => j !== i))}>
                  Bu kişiyi çıkar
                </button>
              )}
            </fieldset>
          ))}
          {rows.length < N_MAX && (
            <button type="button" className="secondary" onClick={() => setRows([...rows, { name: '', email: '' }])}>
              Kişi ekle
            </button>
          )}
          <Field
            label="Eşik K (kasayı açmak için gereken parça sayısı)"
            type="number"
            required
            min={K_MIN}
            max={n}
            value={k}
            onChange={(e) => setK(Number(e.target.value))}
            error={kErr}
          />
          {!kErr && (
            <p role="status">
              {n} kişiden en az {withPossessive(k)} olmadan kasa açılamaz.
            </p>
          )}
          {task.busy && <Progress text={task.busy.text} value={task.busy.value} />}
          <div className="actions">
            {editing && (
              <button type="button" className="secondary" onClick={() => setEditing(false)}>
                Vazgeç
              </button>
            )}
            <button type="button" onClick={submit} disabled={!!task.busy || !!kErr}>
              {hasShares ? 'Parçaları yeniden oluştur' : 'Parçaları oluştur'}
            </button>
          </div>
        </div>
      )}
      {dialog}
    </section>
  );
}

export function TrusteesPage() {
  const { vaults, error } = useVaults();
  return (
    <>
      <h1>Güvenilir kişiler</h1>
      <p className="muted">
        Kasa anahtarı tarayıcınızda parçalara bölünür; parçalar sunucuya ve e-postalara konmaz. Her kartı ilgili kişiye kendiniz iletin.
      </p>
      <Notice kind="error">{error}</Notice>
      {vaults?.length === 0 && <Notice kind="info">Önce bir kasa oluşturun.</Notice>}
      {vaults?.map((v) => <VaultTrustees key={v.id} summary={v} />)}
    </>
  );
}
