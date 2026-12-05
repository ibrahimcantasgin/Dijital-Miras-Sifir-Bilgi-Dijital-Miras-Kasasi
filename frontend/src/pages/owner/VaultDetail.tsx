/** Kasa ayrıntısı ve varlıklar (UC-03, Şekil 3.1). Varlık tarayıcıda AES-256-GCM ile şifrelenir. */
import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { Link, useParams } from 'react-router-dom';
import { decryptAsset, encryptAsset, type AssetPlain } from '@dm/crypto';
import { ASSET_TYPES, type AssetDto, type AssetType } from '@dm/shared';
import { get, post } from '../../api';
import { Field, Notice, Progress, Select, StateBadge, TextArea, useTask } from '../../ui';
import { LOCKED, lockedMessage, useVault } from '../../vaults';
import { AssetView, readFileB64, toPlain, TYPE_FIELDS, TYPE_LABELS, validateDraft, type AssetDraft, type DraftErrors } from '../../assets';

function newKey(): string {
  return crypto.randomUUID();
}

export function VaultDetailPage() {
  const { id } = useParams<{ id: string }>();
  const { vault, error, reload } = useVault(id!);
  const [assets, setAssets] = useState<{ id: string; plain: AssetPlain | null }[] | null>(null);
  const [draft, setDraft] = useState<AssetDraft>({ type: 'HESAP', title: '', fields: {} });
  const [errs, setErrs] = useState<DraftErrors | null>(null);
  const [idemKey, setIdemKey] = useState(newKey);
  const [saved, setSaved] = useState<string | null>(null);
  const task = useTask();

  useEffect(() => {
    if (!vault) return;
    (async () => {
      const list = await get<AssetDto[]>(`/vaults/${vault.id}/assets`);
      setAssets(
        await Promise.all(
          list.map(async (a) => {
            try {
              return { id: a.id, plain: await decryptAsset(a, vault.key) };
            } catch {
              return { id: a.id, plain: null };
            }
          }),
        ),
      );
    })().catch(() => setAssets([]));
  }, [vault]);

  const locked = useMemo(() => !!vault && LOCKED.includes(vault.state), [vault]);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const v = validateDraft(draft);
    setErrs(v);
    setSaved(null);
    if (v || !vault) return;
    void task.run(async (step) => {
      step('Varlık tarayıcıda şifreleniyor…', 30);
      const enc = await encryptAsset(toPlain(draft), vault.key);
      step('Şifreli varlık gönderiliyor…', 70);
      // FR-4.2.5: aynı istek anahtarı ile yeniden gönderim ikinci kayıt oluşturmaz (ağ kesintisi)
      await post(`/vaults/${vault.id}/assets`, enc, { 'Idempotency-Key': idemKey });
      setDraft({ type: draft.type, title: '', fields: {} });
      setIdemKey(newKey());
      setSaved('Varlık şifrelenerek kaydedildi.');
      await reload();
    });
  };

  if (error) return <Notice kind="error">{error}</Notice>;
  if (!vault) return <p role="status">Kasa yükleniyor…</p>;

  return (
    <>
      <p className="small">
        <Link to="/kasalar">← Kasalarım</Link>
      </p>
      <div className="row">
        <h1 style={{ margin: 0 }}>{vault.name}</h1>
        <StateBadge state={vault.state} />
      </div>
      <p className="small muted">
        Kısa kimlik <span className="mono">{vault.shortId}</span> · Anahtar sürümü {vault.keyVersion} ·{' '}
        <Link to={`/mirascilar#${vault.id}`}>Mirasçılar</Link> · <Link to={`/guvenilir-kisiler#${vault.id}`}>Güvenilir kişiler ve parçalar</Link>
      </p>
      {locked && <Notice kind="warning">{lockedMessage}</Notice>}

      <h2>Varlıklar</h2>
      {!assets && <p role="status">Varlıklar çözülüyor…</p>}
      {assets?.length === 0 && <p className="muted">Bu kasada henüz varlık yok.</p>}
      {assets?.map((a) => (a.plain ? <AssetView key={a.id} asset={a.plain} /> : <Notice key={a.id} kind="error">Bir varlık çözülemedi (bütünlük doğrulaması başarısız).</Notice>))}

      {!locked && (
        <div className="card">
          <h2>Varlık ekle</h2>
          <Notice kind="error">{task.error ?? errs?.size}</Notice>
          <Notice kind="success">{saved}</Notice>
          <form onSubmit={submit} noValidate>
            <Select
              label="Tür"
              required
              value={draft.type}
              onChange={(e) => setDraft({ type: e.target.value as AssetType, title: draft.title, fields: {} })}
              options={ASSET_TYPES.map((t) => ({ value: t, label: TYPE_LABELS[t] }))}
            />
            <Field label="Başlık" required maxLength={200} value={draft.title} onChange={(e) => setDraft({ ...draft, title: e.target.value })} error={errs?.title} />
            {TYPE_FIELDS[draft.type].map((f) =>
              f.multiline ? (
                <TextArea
                  key={f.key}
                  label={f.label}
                  required={f.required}
                  value={draft.fields[f.key] ?? ''}
                  onChange={(val) => setDraft({ ...draft, fields: { ...draft.fields, [f.key]: val } })}
                  error={errs?.fields[f.key]}
                />
              ) : (
                <Field
                  key={f.key}
                  label={f.label}
                  required={f.required}
                  type={f.secret ? 'password' : 'text'}
                  autoComplete="off"
                  value={draft.fields[f.key] ?? ''}
                  onChange={(e) => setDraft({ ...draft, fields: { ...draft.fields, [f.key]: e.target.value } })}
                  error={errs?.fields[f.key]}
                />
              ),
            )}
            {draft.type === 'BELGE' && (
              <Field
                label="Dosya"
                required
                type="file"
                hint="En fazla 1 MB. Dosya tarayıcınızda şifrelenir."
                error={errs?.file}
                onChange={async (e) => {
                  const f = e.target.files?.[0];
                  setDraft({ ...draft, file: f ? { name: f.name, mime: f.type, dataB64: await readFileB64(f) } : null });
                }}
              />
            )}
            {task.busy && <Progress text={task.busy.text} value={task.busy.value} />}
            <div className="actions">
              <button type="submit" disabled={!!task.busy}>
                Şifrele ve kaydet
              </button>
            </div>
          </form>
        </div>
      )}
    </>
  );
}
