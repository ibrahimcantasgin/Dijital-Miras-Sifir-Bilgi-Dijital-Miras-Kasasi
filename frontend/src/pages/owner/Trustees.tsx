/**
 * Güvenilir kişiler, K/N eşiği ve parça dağıtımı (Figma 04, UC-06, Şekil 3.3).
 * Kasa anahtarı tarayıcıda N parçaya bölünür; sunucuya yalnız taahhüt özetleri gider. Parça değerleri yalnız bu
 * sayfanın belleğindedir; kart indirilmeden sayfa kapanırsa kaybolur (A3) ve yeniden oluşturmak gerekir.
 */
import { useEffect, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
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
import { isValidThreshold, isValidFullName, isValidPhone, K_MIN, N_MAX, normalizeEmail, normalizeFullName, type AssetDto, type VaultDetail } from '@dm/shared';
import { get, post, put } from '../../api';
import { maskEmail } from '../../format';
import { withPossessive } from '../../tr';
import { useSession } from '../../session';
import { Badge, Check, downloadBlob, Field, Loading, Notice, PageHeader, Progress, StateBadge, useConfirm, useTask } from '../../ui';
import { LOCKED, lockedMessage, openName, useCurrentVault, useVault, VaultSwitcher, releaseCopy } from '../../vaults';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

interface Person {
  name: string;
  email: string;
  phone: string;
}

/** Bellekteki kartlar: indeks → parça değeri */
type Cards = { vaultId: string; version: number; shares: Share[] } | null;

/** "+ Kişi Ekle" satır içi formu */
function AddPersonForm({ people, onAdd, onCancel }: { people: Person[]; onAdd(p: Person): void; onCancel(): void }) {
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [touched, setTouched] = useState(false);
  const dup = people.some((p) => normalizeEmail(p.email) === normalizeEmail(email));
  const errs = {
    name: !isValidFullName(normalizeFullName(name)) ? 'Ad soyadı harflerle yaz (ör. Ahmet Kara).' : null,
    phone: phone.trim() && !isValidPhone(phone.trim()) ? 'Geçerli bir telefon numarası gir (ör. +90 555 000 00 00).' : null,
    email: !EMAIL_RE.test(email) ? 'Geçerli bir e-posta adresi gir.' : dup ? 'Bu e-posta listede zaten var; her kişinin farklı adresi olmalı.' : null,
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    setTouched(true);
    if (errs.name || errs.email || errs.phone) return;
    onAdd({ name: normalizeFullName(name), email: email.trim(), phone: phone.trim() });
    setName('');
    setPhone('');
    setEmail('');
    setTouched(false);
  };
  return (
    <form onSubmit={submit} noValidate style={{ marginTop: '1.4rem', paddingTop: '1.4rem', borderTop: '1px solid var(--line)' }}>
      <div className="form-grid">
        <Field label="Ad soyad" required value={name} onChange={(e) => setName(e.target.value)} error={touched ? errs.name : null} autoFocus autoComplete="off" />
        <Field label="E-posta" type="email" required value={email} onChange={(e) => setEmail(e.target.value)} error={touched ? errs.email : null} autoComplete="off" />
        <Field label="Telefon (isteğe bağlı)" type="tel" value={phone} onChange={(e) => setPhone(e.target.value)} error={touched ? errs.phone : null} autoComplete="off" />
      </div>
      <div className="actions">
        <button type="submit">Listeye ekle</button>
        <button type="button" className="secondary" onClick={onCancel}>
          Vazgeç
        </button>
      </div>
    </form>
  );
}

export function TrusteesPage() {
  const { kek, forgetVaultKey } = useSession();
  const { vaults, error: listError, currentId } = useCurrentVault();
  const { vault, reload, error } = useVault(currentId);
  const [names, setNames] = useState<Record<number, string>>({});
  const [people, setPeople] = useState<Person[]>([]);
  const [k, setK] = useState(2);
  const [adding, setAdding] = useState(false);
  const [cards, setCards] = useState<Cards>(null);
  const [editing, setEditing] = useState(false);
  /** "Bizzat teslim ettim" kutuları: parça indeksi → işaretli */
  const [handed, setHanded] = useState<Record<number, boolean>>({});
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

  // Kasa değişince taslak sıfırlanır
  useEffect(() => {
    setPeople([]);
    setEditing(false);
    setAdding(false);
    setHanded({});
    setK(2);
  }, [currentId]);

  const myCards = cards && vault && cards.vaultId === vault.id ? cards : null;
  // A3: teslim edilmemiş kart varken sayfadan çıkışta uyar
  const undelivered = !!myCards && !!vault && vault.shares.some((s) => s.keyVersion === myCards.version && s.state === 'DAGITIM_BEKLIYOR');
  useEffect(() => {
    if (!undelivered) return;
    const h = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', h);
    return () => window.removeEventListener('beforeunload', h);
  }, [undelivered]);

  const header = (
    <PageHeader
      title="Güvenilir Kişiler"
      subtitle="365 gün giriş yapmazsan kasayı bu kişilerin anahtar parçaları açar."
      side={
        <>
          <VaultSwitcher vaults={vaults} currentId={currentId} />
          {vault && <StateBadge state={vault.state} />}
        </>
      }
    />
  );
  if (listError || error)
    return (
      <>
        {header}
        <Notice kind="error">{listError ?? error}</Notice>
      </>
    );
  if (vaults && vaults.length === 0)
    return (
      <>
        {header}
        <Notice kind="info" title="Önce bir kasa oluştur">
          Güvenilir kişi eklemek için <Link to="/kasalar">Kasalarım</Link> sayfasından bir kasa oluştur.
        </Notice>
      </>
    );
  if (!vault)
    return (
      <>
        {header}
        <Loading />
      </>
    );

  const locked = LOCKED.includes(vault.state);
  const current = vault.shares.filter((s) => s.keyVersion === vault.keyVersion && s.state !== 'GECERSIZ');
  const hasShares = current.length > 0;
  const drafting = !locked && (!hasShares || editing);
  const n = drafting ? people.length : (vault.n ?? current.length);
  const needPeople = drafting && n < K_MIN;
  const kErr =
    !drafting || needPeople
      ? null
      : k > n
        ? `K, N'den büyük olamaz (${K_MIN} ≤ K ≤ N).`
        : !isValidThreshold(k, n)
          ? `K en az ${K_MIN}, N en fazla ${N_MAX} olmalıdır.`
          : null;
  // Eski kayıttaki ad yeni kurala uymuyorsa parçalar gönderilmeden önce uyarılır
  const badName = drafting ? people.find((p) => !isValidFullName(normalizeFullName(p.name))) : undefined;

  const trusteeInputs = async (shares: Share[], key: CryptoKey) =>
    Promise.all(
      shares.map(async (s, i) => ({
        index: s.index,
        email: normalizeEmail(people[i].email),
        nameEnc: await sealText(people[i].name.trim(), key),
        fullName: normalizeFullName(people[i].name),
        phone: people[i].phone || null,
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
      setCards({ vaultId: vault.id, version: vault.keyVersion, shares });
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
      const heirs = await Promise.all(
        vault.heirs.map(async (h) => ({
          id: h.id,
          nameEnc: await sealText(await openName(h.nameEnc, vault.key, ''), newKey),
        })),
      );
      step('Yeni parçalar oluşturuluyor…', 65);
      const shares = await splitKey(newKey, k, n);
      const trustees = await trusteeInputs(shares, newKey);
      step('Tek işlemde gönderiliyor…', 85);
      await put<VaultDetail>(`/vaults/${vault.id}/rekey`, {
        newKeyVersion: vault.keyVersion + 1,
        wrappedKey: await wrapKey(newKey, kek!),
        releaseKey: await releaseCopy(newKey),
        nameEnc: await sealText(vault.name, newKey),
        k,
        assets: reAssets,
        heirs,
        trustees,
      });
      forgetVaultKey(vault.id);
      setCards({ vaultId: vault.id, version: vault.keyVersion + 1, shares });
      setEditing(false);
      await reload();
    });

  const submit = () => {
    if (kErr || needPeople || badName) return;
    ask({
      title: hasShares ? 'Parçaları yeniden oluştur' : 'Parçaları oluştur',
      body: hasShares ? (
        <>
          <p>Yeni bir kasa anahtarı üretilecek ve tüm varlıklar yeniden şifrelenecek. Güvenilir kişilerdeki eski kartların tümü GEÇERSİZ olur.</p>
          <p>Yeni kartları indirip kişilere teslim edene kadar kasa TASLAK kalır.</p>
        </>
      ) : (
        <p>
          Anahtar {n} parçaya bölünecek; kasayı açmak için en az {k} parça gerekecek. Kartları indirip her kişiye kendin ileteceksin.
        </p>
      ),
      confirmText: hasShares ? 'Yeniden oluştur' : 'Parçaları oluştur',
      danger: hasShares,
      action: () => void (hasShares ? rekey() : distribute()),
    });
  };

  const download = (s: Share) =>
    downloadBlob(
      `dijital-miras-kart-${vault.shortId}-s${myCards!.version}-p${s.index}.txt`,
      encodeShareCard({ vaultShortId: vault.shortId, version: myCards!.version, index: s.index, share: s.value }),
    );

  const markDelivered = (index: number) =>
    task.run(async () => {
      await post(`/vaults/${vault.id}/shares/${index}/delivered`, { handedOver: true });
      setHanded({});
      await reload();
    });

  const startEdit = () => {
    setPeople(current.map((s) => ({ name: s.trusteeFullName ?? names[s.index] ?? '', email: s.trusteeEmail, phone: s.trusteePhone ?? '' })));
    setK(vault.k ?? 2);
    setEditing(true);
  };

  const setKClamped = (v: number) => setK(Number.isFinite(v) ? Math.max(1, Math.min(N_MAX + 1, Math.round(v))) : K_MIN);

  return (
    <>
      {header}
      {locked && (
        <Notice kind="warning" title="Kasa kilitli">
          {lockedMessage}
        </Notice>
      )}
      <Notice kind="error">{task.error}</Notice>
      {undelivered && (
        <Notice kind="warning" title="Kartları şimdi indir">
          Kartlar yalnız bu sayfanın belleğinde. Her kartı indirip kişisine bizzat teslim et, sonra teslim kutusunu işaretleyip “Teslim edildi”ye bas. Sayfayı kapatırsan kartlar silinir ve
          parçaları yeniden oluşturman gerekir.
        </Notice>
      )}
      {hasShares && !myCards && !editing && current.some((s) => s.state === 'DAGITIM_BEKLIYOR') && (
        <Notice kind="warning" title="Dağıtım tamamlanmadı">
          Teslim edilmemiş kartlar bu oturumda yok. Kartları yeniden almak için parçaları yeniden oluştur.
        </Notice>
      )}

      <div className="two-col">
        <section className="card" aria-labelledby="kisiler">
          <h2 id="kisiler">Kişiler (N = {n})</h2>
          <p className="card-sub">Süre dolduğunda bu bilgiler mirasçılarına iletilir: ad soyad, e-posta ve varsa telefon. Ölüm belgesi onaylanırsa bu kişilere gerek kalmaz.</p>
          {drafting ? (
            <>
              {people.length === 0 && !adding && <p className="muted">Henüz kişi yok. Sağdaki “+ Kişi Ekle” ile en az {K_MIN} güvenilir kişi ekle.</p>}
              <ul className="list">
                {people.map((p, i) => (
                  <li className="list-row" key={`${p.email}-${i}`}>
                    <div className="main">
                      <div className="title">{p.name}</div>
                      <div className="sub">
                        {maskEmail(p.email)}
                        {p.phone && ` · ${p.phone}`}
                      </div>
                    </div>
                    <div className="side">
                      <button type="button" className="link danger-link" onClick={() => setPeople(people.filter((_, j) => j !== i))} disabled={!!task.busy}>
                        Çıkar
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
              {adding && (
                <AddPersonForm
                  people={people}
                  onAdd={(p) => {
                    setPeople([...people, p]);
                    if (people.length + 1 >= N_MAX) setAdding(false);
                  }}
                  onCancel={() => setAdding(false)}
                />
              )}
            </>
          ) : (
            <ul className="list">
              {current.map((s) => {
                const card = myCards?.version === s.keyVersion ? myCards.shares.find((x) => x.index === s.index) : undefined;
                return (
                  <li key={s.index}>
                  <div className="list-row">
                    <div className="main">
                      <div className="title">{s.trusteeFullName ?? names[s.index] ?? '…'}</div>
                      <div className="sub">
                        {maskEmail(s.trusteeEmail)}
                        {s.trusteePhone && ` · ${s.trusteePhone}`} · Parça {s.index}
                      </div>
                    </div>
                    <div className="side">
                      {s.state === 'DAGITILDI' ? (
                        <Badge tone="ok">Teslim edildi</Badge>
                      ) : card ? (
                        <button type="button" className="link" onClick={() => download(card)}>
                          Kartı indir
                        </button>
                      ) : (
                        <StateBadge state={s.state} />
                      )}
                    </div>
                  </div>
                  {card && s.state === 'DAGITIM_BEKLIYOR' && !locked && (
                    <div className="list-detail handover">
                      <Check label="Parçayı bu kişiye bizzat teslim ettim" checked={!!handed[s.index]} onChange={(v) => setHanded({ ...handed, [s.index]: v })} disabled={!!task.busy} />
                      <button type="button" className="secondary" onClick={() => void markDelivered(s.index)} disabled={!!task.busy || !handed[s.index]}>
                        Teslim edildi
                      </button>
                    </div>
                  )}
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        <section className="card" aria-labelledby="esik">
          <h2 id="esik" style={{ marginBottom: '0.4rem' }}>
            Eşik (K)
          </h2>
          <p className="muted small" style={{ marginTop: 0 }}>
            Kasayı açmak için gereken parça
          </p>
          {drafting ? (
            <>
              <div className="stepper" role="group" aria-label="Eşik K">
                <button type="button" onClick={() => setKClamped(k - 1)} aria-label="K'yı azalt" disabled={k <= 1}>
                  –
                </button>
                <input
                  className={`input${kErr ? ' input--error' : ''}`}
                  type="number"
                  inputMode="numeric"
                  min={K_MIN}
                  max={Math.max(K_MIN, n)}
                  value={k}
                  aria-label="Eşik K"
                  aria-invalid={!!kErr}
                  aria-describedby="k-durum"
                  onChange={(e) => setKClamped(Number(e.target.value))}
                />
                <button type="button" onClick={() => setKClamped(k + 1)} aria-label="K'yı artır" disabled={k > N_MAX}>
                  +
                </button>
              </div>
              <p id="k-durum" role={kErr ? 'alert' : 'status'} className={kErr ? 'field-error' : 'muted small'} style={{ margin: '1rem 0 1.6rem' }}>
                {kErr
                  ? `✕ ${kErr}`
                  : needPeople
                    ? `Parçaları oluşturmak için en az ${K_MIN} güvenilir kişi ekle.`
                    : `${n} kişiden en az ${withPossessive(k)} olmadan süre dolunca kasa açılamaz.`}
              </p>
              {task.busy && <Progress text={task.busy.text} value={task.busy.value} />}
              {badName && (
                <p className="field-error" role="alert">
                  ✕ “{badName.name || badName.email}” adı yalnız harf, boşluk, nokta, kesme işareti ve tire içerebilir. Kişiyi çıkarıp yeniden ekle.
                </p>
              )}
              <div className="stack">
                <button type="button" className="block" onClick={submit} disabled={!!task.busy || !!kErr || needPeople || !!badName}>
                  {hasShares ? 'Parçaları Yeniden Oluştur' : 'Parçaları Oluştur'}
                </button>
                <button type="button" className="secondary block" onClick={() => setAdding(true)} disabled={adding || people.length >= N_MAX || !!task.busy}>
                  + Kişi Ekle
                </button>
                {editing && (
                  <button type="button" className="secondary block" onClick={() => setEditing(false)} disabled={!!task.busy}>
                    Vazgeç
                  </button>
                )}
              </div>
            </>
          ) : (
            <>
              <div className="big-count ok" style={{ margin: '1.2rem 0 0.6rem' }}>
                <strong>{vault.k}</strong>
                <span>/ {vault.n}</span>
              </div>
              <p className="muted small">
                {vault.n} kişiden en az {withPossessive(vault.k ?? 0)} olmadan süre dolunca kasa açılamaz. Anahtar sürümü {vault.keyVersion}.
              </p>
              {task.busy && <Progress text={task.busy.text} value={task.busy.value} />}
              {!locked && (
                <button type="button" className="secondary block" onClick={startEdit} disabled={!!task.busy}>
                  Parçaları yeniden oluştur…
                </button>
              )}
            </>
          )}
        </section>
      </div>
      {dialog}
    </>
  );
}
