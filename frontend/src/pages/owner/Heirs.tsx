/**
 * Mirasçılar ve kasa erişim yetkisi (Figma 03, UC-04, UC-05, Şekil 3.2).
 * Ad ve yakınlık kasa anahtarıyla şifrelenir; e-posta yalnız bildirim içindir.
 */
import { useEffect, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { sealText } from '@dm/crypto';
import { ErrorCode, normalizeEmail, sortTr, type HeirDto } from '@dm/shared';
import { ApiError, del, post, put } from '../../api';
import { decodeHeirLabel, encodeHeirLabel, RELATIONS, type HeirLabel } from '../../format';
import { Badge, Field, Loading, Notice, PageHeader, Progress, Select, StateBadge, useConfirm, useTask } from '../../ui';
import { LOCKED, lockedMessage, openName, useCurrentVault, useVault, VaultSwitcher } from '../../vaults';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function HeirsPage() {
  const { vaults, error: listError, currentId } = useCurrentVault();
  const { vault, reload, error } = useVault(currentId);
  const [labels, setLabels] = useState<Record<string, HeirLabel>>({});
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [relation, setRelation] = useState(RELATIONS[1]);
  const [touched, setTouched] = useState(false);
  const [emailErr, setEmailErr] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const task = useTask();
  const { ask, dialog } = useConfirm();

  useEffect(() => {
    if (!vault) return;
    (async () => {
      const out: Record<string, HeirLabel> = {};
      for (const h of vault.heirs) out[h.id] = decodeHeirLabel(await openName(h.nameEnc, vault.key));
      setLabels(out);
    })();
  }, [vault]);

  const header = (
    <PageHeader
      title="Mirasçılar"
      subtitle="Kasana kimlerin erişebileceğini belirle."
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
          Mirasçı eklemek için <Link to="/kasalar">Kasalarım</Link> sayfasından bir kasa oluştur.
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
  const nameErr = touched && !name.trim() ? 'Ad soyad boş olamaz.' : null;
  const emailError = emailErr ?? (touched && !EMAIL_RE.test(email) ? 'Geçerli bir e-posta adresi gir.' : null);

  const add = (e: FormEvent) => {
    e.preventDefault();
    setTouched(true);
    setEmailErr(null);
    setDone(null);
    if (!name.trim() || !EMAIL_RE.test(email)) return;
    void task.run(async (step) => {
      step('Ad şifreleniyor…', 40);
      try {
        await post<HeirDto>(`/vaults/${vault.id}/heirs`, {
          email: normalizeEmail(email),
          nameEnc: await sealText(encodeHeirLabel({ name, relation }), vault.key),
        });
      } catch (err) {
        // Şekil 3.2: aynı e-posta hatası alanın altında
        if (err instanceof ApiError && err.code === ErrorCode.MIRASCI_MEVCUT) {
          setEmailErr('Bu e-posta zaten kayıtlı.');
          return;
        }
        throw err;
      }
      setDone(`${name.trim()} mirasçı olarak eklendi. Kasaya erişebilmesi için “Yetki ver” ile yetkilendir.`);
      setName('');
      setEmail('');
      setTouched(false);
      await reload();
    });
  };

  const setGrant = (h: HeirDto, give: boolean) => {
    const who = labels[h.id]?.name ?? h.email;
    ask({
      title: give ? 'Kasa erişim yetkisi ver' : 'Kasa erişim yetkisini geri al',
      body: give ? (
        <p>
          <strong>{who}</strong> ({h.email}) kasa talebe açıldığında erişim talebi oluşturabilecek. İçeriği görmek için yine de yeterli sayıda
          güvenilir kişinin parça sunması gerekir.
        </p>
      ) : (
        <p>
          <strong>{who}</strong> artık bu kasa için talep oluşturamayacak ve içeriği görüntüleyemeyecek.
        </p>
      ),
      confirmText: give ? 'Yetki ver' : 'Yetkiyi geri al',
      danger: !give,
      action: () =>
        void task.run(async () => {
          setDone(null);
          if (give) await put(`/vaults/${vault.id}/heirs/${h.id}/grant`);
          else await del(`/vaults/${vault.id}/heirs/${h.id}/grant`);
          await reload();
        }),
    });
  };

  const heirs = sortTr(vault.heirs, (h) => labels[h.id]?.name ?? h.email);

  return (
    <>
      {header}
      {locked && (
        <Notice kind="warning" title="Kasa kilitli">
          {lockedMessage}
        </Notice>
      )}
      <Notice kind="error">{task.error}</Notice>
      <Notice kind="success">{done}</Notice>

      {!locked && (
        <section className="card" aria-labelledby="mirasci-ekle">
          <h2 id="mirasci-ekle" style={{ marginBottom: '0.8rem' }}>
            Mirasçı ekle
          </h2>
          <form className="inline-form" onSubmit={add} noValidate>
            <Field label="Ad soyad" required value={name} onChange={(e) => setName(e.target.value)} error={nameErr} autoComplete="off" />
            <Field
              label="E-posta"
              type="email"
              required
              value={email}
              onChange={(e) => {
                setEmail(e.target.value);
                setEmailErr(null);
              }}
              error={emailError}
              autoComplete="off"
            />
            <Select label="Yakınlık" value={relation} onChange={(e) => setRelation(e.target.value)} options={RELATIONS.map((r) => ({ value: r, label: r }))} />
            <div className="btn-cell">
              <button type="submit" className="block" disabled={!!task.busy} style={{ minWidth: '10rem' }}>
                Ekle
              </button>
            </div>
          </form>
          {task.busy && <Progress text={task.busy.text} value={task.busy.value} />}
          <p className="small muted" style={{ margin: 0 }}>
            Mirasçıya içerik içermeyen bir bilgilendirme e-postası gönderilir. Eklemek erişim vermez; erişim için ayrıca “Yetki ver” gerekir.
          </p>
        </section>
      )}

      <section className="card" aria-labelledby="mirasci-listesi">
        <h2 id="mirasci-listesi">Mirasçı listesi</h2>
        {heirs.length === 0 ? (
          <p className="muted">Henüz mirasçı yok.</p>
        ) : (
          <ul className="list">
            {heirs.map((h) => {
              const l = labels[h.id];
              const active = h.grant === 'AKTIF';
              return (
                <li className="list-row" key={h.id}>
                  <div className="main">
                    <div className="title">{l?.name ?? '…'}</div>
                    <div className="sub">
                      {l?.relation ? `${l.relation} · ` : ''}
                      {h.email}
                    </div>
                  </div>
                  <div className="side">
                    {active ? <Badge tone="ok">AKTİF</Badge> : <Badge tone="neutral">{h.grant === 'GERI_ALINDI' ? 'GERİ ALINDI' : 'YETKİ YOK'}</Badge>}
                    {!locked &&
                      (active ? (
                        <button type="button" className="link" onClick={() => setGrant(h, false)} disabled={!!task.busy}>
                          Geri al
                        </button>
                      ) : (
                        <button type="button" className="link" onClick={() => setGrant(h, true)} disabled={!!task.busy}>
                          Yetki ver
                        </button>
                      ))}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>
      {dialog}
    </>
  );
}
