/** Yeni varlık (Figma 02, Şekil 3.1, UC-03). Varlık kaydedilmeden önce tarayıcıda AES-256-GCM ile şifrelenir. */
import { useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { encryptAsset } from '@dm/crypto';
import { ASSET_TYPES, type AssetType } from '@dm/shared';
import { post } from '../../api';
import { readFileB64, toPlain, TYPE_CHIPS, TYPE_FIELDS, validateDraft, type AssetDraft, type DraftErrors } from '../../assets';
import { Field, Loading, Notice, PageHeader, Progress, StateBadge, TextArea, useTask } from '../../ui';
import { LOCKED, lockedMessage, useVault } from '../../vaults';

export function AddAssetPage() {
  const { id } = useParams<{ id: string }>();
  const { vault, error } = useVault(id);
  const nav = useNavigate();
  const [draft, setDraft] = useState<AssetDraft>({ type: 'HESAP', title: '', fields: {} });
  const [errs, setErrs] = useState<DraftErrors | null>(null);
  // FR-4.2.5: aynı istek anahtarı ile yeniden gönderim ikinci kayıt oluşturmaz (ağ kesintisi)
  const [idemKey] = useState(() => crypto.randomUUID());
  const task = useTask();

  if (error) return <Notice kind="error">{error}</Notice>;
  if (!vault) return <Loading>Kasa yükleniyor…</Loading>;
  const locked = LOCKED.includes(vault.state);
  const back = `/kasalar/${vault.id}`;

  const setField = (key: string, value: string) => setDraft({ ...draft, fields: { ...draft.fields, [key]: value } });

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const v = validateDraft(draft);
    setErrs(v);
    if (v) return;
    void task.run(async (step) => {
      step('Şifreleniyor…', 30);
      const enc = await encryptAsset(toPlain(draft), vault.key);
      step('Şifrelendi, gönderiliyor…', 70);
      await post(`/vaults/${vault.id}/assets`, enc, { 'Idempotency-Key': idemKey });
      step('Kaydedildi', 100);
      nav(back);
    });
  };

  return (
    <>
      <PageHeader
        back={
          <Link className="back" to={back}>
            ← {vault.name}
          </Link>
        }
        title="Yeni Varlık"
        subtitle="Kaydetmeden önce bu cihazda şifrelenir."
        side={<StateBadge state={vault.state} />}
      />
      {locked ? (
        <Notice kind="warning" title="Kasa kilitli">
          {lockedMessage}
        </Notice>
      ) : (
        <form className="card" onSubmit={submit} noValidate style={{ padding: '2.4rem 3rem' }}>
          <Notice kind="error" compact>
            {task.error ?? errs?.size}
          </Notice>
          <div className="field" role="radiogroup" aria-labelledby="tur-etiket">
            <span className="label" id="tur-etiket">
              Varlık türü <span className="req">(zorunlu)</span>
            </span>
            <div className="chips" style={{ marginBottom: 0 }}>
              {ASSET_TYPES.map((t) => (
                <button
                  key={t}
                  type="button"
                  role="radio"
                  className="chip"
                  aria-checked={draft.type === t}
                  onClick={() => {
                    setErrs(null);
                    setDraft({ type: t as AssetType, title: draft.title, fields: {} });
                  }}
                >
                  {TYPE_CHIPS[t]}
                </button>
              ))}
            </div>
          </div>

          <div className="form-grid">
            <Field
              className="full"
              label="Başlık"
              required
              maxLength={200}
              placeholder="ör. E-posta hesabı"
              value={draft.title}
              onChange={(e) => setDraft({ ...draft, title: e.target.value })}
              error={errs?.title}
            />
            {TYPE_FIELDS[draft.type].map((f) =>
              f.multiline ? (
                <TextArea
                  key={f.key}
                  className={f.half ? undefined : 'full'}
                  label={f.label}
                  required={f.required}
                  value={draft.fields[f.key] ?? ''}
                  onChange={(val) => setField(f.key, val)}
                  error={errs?.fields[f.key]}
                />
              ) : (
                <Field
                  key={f.key}
                  className={f.half ? undefined : 'full'}
                  label={f.label}
                  required={f.required}
                  type={f.secret ? 'password' : 'text'}
                  autoComplete="off"
                  value={draft.fields[f.key] ?? ''}
                  onChange={(e) => setField(f.key, e.target.value)}
                  error={errs?.fields[f.key]}
                />
              ),
            )}
            {draft.type === 'BELGE' && (
              <Field
                className="full"
                label="Dosya"
                required
                type="file"
                hint="En fazla 1 MB. Dosya tarayıcında şifrelenir."
                error={errs?.file}
                onChange={async (e) => {
                  const f = e.target.files?.[0];
                  setDraft({ ...draft, file: f ? { name: f.name, mime: f.type, dataB64: await readFileB64(f) } : null });
                }}
              />
            )}
          </div>

          {task.busy && <Progress text={task.busy.text} value={task.busy.value} />}
          <div className="actions">
            <button type="submit" disabled={!!task.busy}>
              Şifrele ve Kaydet
            </button>
            <button type="button" className="secondary" disabled={!!task.busy} onClick={() => nav(back)}>
              Vazgeç
            </button>
          </div>
        </form>
      )}
    </>
  );
}
