/** Mirasçılar ve kasa erişim yetkisi (UC-04, UC-05, Şekil 3.2). Ad kasa anahtarıyla şifrelenir; e-posta bildirim içindir. */
import { useEffect, useState, type FormEvent } from 'react';
import { sealText } from '@dm/crypto';
import { ErrorCode, normalizeEmail, type HeirDto } from '@dm/shared';
import { ApiError, del, post, put } from '../../api';
import { Field, Notice, Progress, StateBadge, useConfirm, useTask } from '../../ui';
import { LOCKED, lockedMessage, openName, useVault, useVaults, type OpenVault } from '../../vaults';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function VaultHeirs({ summary }: { summary: OpenVault }) {
  const { vault, reload } = useVault(summary.id);
  const [names, setNames] = useState<Record<string, string>>({});
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [touched, setTouched] = useState(false);
  const [emailErr, setEmailErr] = useState<string | null>(null);
  const task = useTask();
  const { ask, dialog } = useConfirm();

  useEffect(() => {
    if (!vault) return;
    (async () => {
      const out: Record<string, string> = {};
      for (const h of vault.heirs) out[h.id] = await openName(h.nameEnc, vault.key);
      setNames(out);
    })();
  }, [vault]);

  if (!vault) return <p role="status">Yükleniyor…</p>;
  const locked = LOCKED.includes(vault.state);

  const add = (e: FormEvent) => {
    e.preventDefault();
    setTouched(true);
    setEmailErr(null);
    if (!name.trim() || !EMAIL_RE.test(email)) return;
    void task.run(async (step) => {
      step('Ad şifreleniyor…', 40);
      try {
        await post<HeirDto>(`/vaults/${vault.id}/heirs`, { email: normalizeEmail(email), nameEnc: await sealText(name.trim(), vault.key) });
      } catch (err) {
        // Şekil 3.2: aynı e-posta hatası alanın altında
        if (err instanceof ApiError && err.code === ErrorCode.MIRASCI_MEVCUT) {
          setEmailErr('Bu e-posta adresi bu kasada zaten mirasçı olarak kayıtlı.');
          return;
        }
        throw err;
      }
      setName('');
      setEmail('');
      setTouched(false);
      await reload();
    });
  };

  const setGrant = (h: HeirDto, give: boolean) =>
    ask({
      title: give ? 'Kasa erişim yetkisi ver' : 'Kasa erişim yetkisini geri al',
      body: give ? (
        <p>
          <strong>{names[h.id]}</strong> ({h.email}) kasa talebe açıldığında erişim talebi oluşturabilecek. İçeriği görmek için yine de yeterli sayıda
          güvenilir kişinin parça sunması gerekir.
        </p>
      ) : (
        <p>
          <strong>{names[h.id]}</strong> artık bu kasa için talep oluşturamayacak ve içeriği görüntüleyemeyecek.
        </p>
      ),
      confirmText: give ? 'Yetki ver' : 'Yetkiyi geri al',
      danger: !give,
      action: () =>
        void task.run(async () => {
          if (give) await put(`/vaults/${vault.id}/heirs/${h.id}/grant`);
          else await del(`/vaults/${vault.id}/heirs/${h.id}/grant`);
          await reload();
        }),
    });

  return (
    <section className="card" id={vault.id}>
      <div className="row">
        <h2 style={{ margin: 0 }}>{vault.name}</h2>
        <StateBadge state={vault.state} />
      </div>
      {locked && <Notice kind="warning">{lockedMessage}</Notice>}
      <Notice kind="error">{task.error}</Notice>
      {vault.heirs.length === 0 ? (
        <p className="muted">Henüz mirasçı yok.</p>
      ) : (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Ad</th>
                <th>E-posta</th>
                <th>Yetki</th>
                <th>
                  <span className="sr-only">İşlem</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {vault.heirs.map((h) => (
                <tr key={h.id}>
                  <td>{names[h.id] ?? '…'}</td>
                  <td style={{ overflowWrap: 'anywhere' }}>{h.email}</td>
                  <td>
                    <StateBadge state={h.grant} />
                  </td>
                  <td>
                    {!locked &&
                      (h.grant === 'AKTIF' ? (
                        <button type="button" className="secondary" onClick={() => setGrant(h, false)} disabled={!!task.busy}>
                          Yetkiyi geri al
                        </button>
                      ) : (
                        <button type="button" onClick={() => setGrant(h, true)} disabled={!!task.busy}>
                          Yetki ver
                        </button>
                      ))}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {!locked && (
        <form onSubmit={add} noValidate style={{ marginTop: '1rem' }}>
          <h3>Mirasçı ekle</h3>
          <Field label="Ad soyad" required value={name} onChange={(e) => setName(e.target.value)} error={touched && !name.trim() ? 'Ad soyad boş olamaz.' : null} />
          <Field
            label="E-posta"
            type="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            hint="Mirasçıya içerik içermeyen bir bilgilendirme e-postası gönderilir."
            error={emailErr ?? (touched && !EMAIL_RE.test(email) ? 'Geçerli bir e-posta adresi girin.' : null)}
          />
          {task.busy && <Progress text={task.busy.text} value={task.busy.value} />}
          <div className="actions">
            <button type="submit" disabled={!!task.busy}>
              Mirasçı ekle
            </button>
          </div>
        </form>
      )}
      {dialog}
    </section>
  );
}

export function HeirsPage() {
  const { vaults, error } = useVaults();
  return (
    <>
      <h1>Mirasçılar</h1>
      <p className="muted">Mirasçı eklemek kasaya erişim vermez; erişim için ayrıca “Yetki ver” gerekir.</p>
      <Notice kind="error">{error}</Notice>
      {vaults?.length === 0 && <Notice kind="info">Önce bir kasa oluşturun.</Notice>}
      {vaults?.map((v) => <VaultHeirs key={v.id} summary={v} />)}
    </>
  );
}
