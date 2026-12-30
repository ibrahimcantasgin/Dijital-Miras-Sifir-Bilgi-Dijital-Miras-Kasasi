/**
 * Mirasçılar ve kasa erişim yetkisi (Figma 03, UC-04, UC-05, Şekil 3.2).
 * Ad ve yakınlık kasa anahtarıyla şifrelenir; e-posta yalnız bildirim içindir.
 * Ölüm belgesi onaylanınca kasa, yetkisi AKTİF olan her mirasçıya doğrudan açılır.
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

/** Satır içi düzenleme: ad, yakınlık ve e-posta. Kaydetmeden önce onay penceresi açılır. */
function EditHeirForm({ h, label, busy, emailTaken, onSave, onCancel }: { h: HeirDto; label: HeirLabel; busy: boolean; emailTaken: boolean; onSave(l: HeirLabel, email: string): void; onCancel(): void }) {
  const [name, setName] = useState(label.name);
  const [email, setEmail] = useState(h.email);
  const [relation, setRelation] = useState(label.relation ?? RELATIONS[RELATIONS.length - 1]);
  const [touched, setTouched] = useState(false);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    setTouched(true);
    if (name.trim() && EMAIL_RE.test(email)) onSave({ name, relation }, normalizeEmail(email));
  };
  return (
    <form className="list-detail" onSubmit={submit} noValidate aria-label={`${label.name} kaydını düzenle`}>
      <div className="inline-form">
        <Field label="Ad soyad" required value={name} onChange={(e) => setName(e.target.value)} error={touched && !name.trim() ? 'Ad soyad boş olamaz.' : null} autoComplete="off" autoFocus />
        <Field
          label="E-posta"
          type="email"
          required
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          error={touched && !EMAIL_RE.test(email) ? 'Geçerli bir e-posta adresi gir.' : emailTaken ? 'Bu e-posta zaten kayıtlı.' : null}
          autoComplete="off"
        />
        <Select label="Yakınlık" value={relation} onChange={(e) => setRelation(e.target.value)} options={RELATIONS.map((r) => ({ value: r, label: r }))} />
      </div>
      <div className="actions">
        <button type="submit" disabled={busy}>
          Kaydet
        </button>
        <button type="button" className="secondary" onClick={onCancel} disabled={busy}>
          Vazgeç
        </button>
      </div>
    </form>
  );
}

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
  const [editing, setEditing] = useState<string | null>(null);
  const [editTaken, setEditTaken] = useState(false);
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
          <strong>{who}</strong> ({h.email}) bu kasanın yetkili mirasçısı olacak. Ölüm belgesi onaylanırsa kasa ona doğrudan açılacak, süre
          dolarsa güvenilir kişilerin parçalarıyla açılacak.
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

  const saveEdit = (h: HeirDto, l: HeirLabel, newEmail: string) => {
    setEditTaken(false);
    ask({
      title: 'Mirasçıyı düzenle',
      body: (
        <>
          <p>
            <strong>{l.name.trim()}</strong> ({newEmail}) olarak kaydedilecek.
          </p>
          {newEmail !== h.email && (
            <p>
              E-posta değişiyor: eski adres bu kasaya artık giremez, yeni adrese bilgilendirme gider. {h.grant === 'AKTIF' && 'Kasa erişim yetkisi yeni adres için geçerli olur. '}
              Varsa incelenen ölüm belgesi başvurusu iptal edilir.
            </p>
          )}
        </>
      ),
      confirmText: 'Kaydet',
      action: () =>
        void task.run(async () => {
          setDone(null);
          try {
            await put(`/vaults/${vault.id}/heirs/${h.id}`, { email: newEmail, nameEnc: await sealText(encodeHeirLabel(l), vault.key) });
          } catch (err) {
            if (err instanceof ApiError && err.code === ErrorCode.MIRASCI_MEVCUT) return setEditTaken(true);
            throw err;
          }
          setEditing(null);
          setDone(`${l.name.trim()} güncellendi.`);
          await reload();
        }),
    });
  };

  const remove = (h: HeirDto) => {
    const who = labels[h.id]?.name ?? h.email;
    const last = h.grant === 'AKTIF' && vault.activeHeirCount === 1;
    ask({
      title: 'Mirasçıyı sil',
      body: (
        <>
          <p>
            <strong>{who}</strong> ({h.email}) bu kasadan silinecek ve portalda bu kasayı artık göremeyecek. Varsa incelenen ölüm belgesi başvurusu iptal edilir.
          </p>
          {last && vault.state === 'HAZIR' && <p>Bu, kasanın son yetkili mirasçısı; silersen kasa TASLAK durumuna döner.</p>}
        </>
      ),
      confirmText: 'Mirasçıyı sil',
      danger: true,
      action: () =>
        void task.run(async () => {
          setDone(null);
          await del(`/vaults/${vault.id}/heirs/${h.id}`);
          setEditing(null);
          setDone(`${who} silindi.`);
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
                <li key={h.id}>
                <div className="list-row">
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
                    {!locked && l && (
                      <>
                        <button
                          type="button"
                          className="link"
                          aria-expanded={editing === h.id}
                          onClick={() => {
                            setEditTaken(false);
                            setEditing(editing === h.id ? null : h.id);
                          }}
                          disabled={!!task.busy}
                        >
                          Düzenle
                        </button>
                        <button type="button" className="link danger-link" onClick={() => remove(h)} disabled={!!task.busy}>
                          Sil
                        </button>
                      </>
                    )}
                  </div>
                </div>
                {editing === h.id && l && !locked && (
                  <EditHeirForm h={h} label={l} busy={!!task.busy} emailTaken={editTaken} onSave={(x, e) => saveEdit(h, x, e)} onCancel={() => setEditing(null)} />
                )}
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
