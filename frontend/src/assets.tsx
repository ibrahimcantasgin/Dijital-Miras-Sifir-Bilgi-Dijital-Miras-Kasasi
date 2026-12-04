/** Varlık türleri, form alanları ve görüntüleme (Şekil 3.1). Sahip ve mirasçı aynı görüntüleyiciyi kullanır. */
import { useState } from 'react';
import { MAX_ASSET_BYTES, type AssetType } from '@dm/shared';
import { assetPayloadSize, type AssetPlain } from '@dm/crypto';
import { downloadBlob } from './ui';

export const TYPE_LABELS: Record<AssetType, string> = {
  HESAP: 'Çevrim içi hesap',
  KRIPTO: 'Kripto cüzdanı',
  BELGE: 'Belge / dosya',
  NOT: 'Serbest not',
};

/** Türe göre form alanları: [anahtar, etiket, zorunlu, gizli mi] */
export const TYPE_FIELDS: Record<AssetType, { key: string; label: string; required: boolean; secret?: boolean; multiline?: boolean }[]> = {
  HESAP: [
    { key: 'Hizmet / adres', label: 'Hizmet veya web adresi', required: true },
    { key: 'Kullanıcı adı', label: 'Kullanıcı adı / e-posta', required: true },
    { key: 'Parola', label: 'Parola', required: false, secret: true },
    { key: 'Not', label: 'Not', required: false, multiline: true },
  ],
  KRIPTO: [
    { key: 'Cüzdan / ağ', label: 'Cüzdan veya ağ', required: true },
    { key: 'Adres', label: 'Cüzdan adresi', required: false },
    { key: 'Kurtarma ifadesi', label: 'Kurtarma ifadesi / özel anahtar', required: true, secret: true, multiline: true },
  ],
  BELGE: [{ key: 'Açıklama', label: 'Açıklama', required: false, multiline: true }],
  NOT: [{ key: 'Metin', label: 'Not metni', required: true, multiline: true }],
};

export interface AssetDraft {
  type: AssetType;
  title: string;
  fields: Record<string, string>;
  file?: { name: string; mime: string; dataB64: string } | null;
}

export interface DraftErrors {
  title?: string;
  fields: Record<string, string>;
  file?: string;
  size?: string;
}

/** FR-4.2.4: zorunlu alanlar ve ≤ 1 MB sınırı tarayıcıda, şifrelemeden önce denetlenir */
export function validateDraft(d: AssetDraft): DraftErrors | null {
  const e: DraftErrors = { fields: {} };
  if (!d.title.trim()) e.title = 'Başlık boş olamaz.';
  for (const f of TYPE_FIELDS[d.type]) {
    if (f.required && !(d.fields[f.key] ?? '').trim()) e.fields[f.key] = `${f.label} boş olamaz.`;
  }
  if (d.type === 'BELGE' && !d.file) e.file = 'Bir dosya seçin.';
  if (!e.title && !Object.keys(e.fields).length && !e.file) {
    const size = assetPayloadSize(toPlain(d));
    if (size > MAX_ASSET_BYTES) e.size = `Varlık ${(size / 1048576).toFixed(2)} MB; en fazla 1 MB olabilir. Daha küçük bir dosya seçin.`;
  }
  return e.title || e.file || e.size || Object.keys(e.fields).length ? e : null;
}

export function toPlain(d: AssetDraft): AssetPlain {
  const fields: Record<string, string> = {};
  for (const f of TYPE_FIELDS[d.type]) {
    const v = (d.fields[f.key] ?? '').trim();
    if (v) fields[f.key] = v;
  }
  return { type: d.type, title: d.title.trim(), fields, ...(d.file ? { file: d.file } : {}) };
}

export async function readFileB64(file: File): Promise<string> {
  const buf = new Uint8Array(await file.arrayBuffer());
  let s = '';
  for (let i = 0; i < buf.length; i += 0x8000) s += String.fromCharCode(...buf.subarray(i, i + 0x8000));
  return btoa(s);
}

function SecretValue({ value }: { value: string }) {
  const [shown, setShown] = useState(false);
  return (
    <span>
      <span className="mono">{shown ? value : '••••••••'}</span>{' '}
      <button type="button" className="link" onClick={() => setShown(!shown)} aria-pressed={shown}>
        {shown ? 'Gizle' : 'Göster'}
      </button>
    </span>
  );
}

export function AssetView({ asset }: { asset: AssetPlain }) {
  const secretKeys = new Set(TYPE_FIELDS[asset.type]?.filter((f) => f.secret).map((f) => f.key));
  return (
    <article className="asset">
      <div className="row">
        <strong>{asset.title}</strong>
        <span className="spacer" />
        <span className="small muted">{TYPE_LABELS[asset.type] ?? asset.type}</span>
      </div>
      <dl>
        {Object.entries(asset.fields).map(([k, v]) => (
          <div key={k} style={{ display: 'contents' }}>
            <dt>{k}</dt>
            <dd style={{ whiteSpace: 'pre-wrap' }}>{secretKeys.has(k) ? <SecretValue value={v} /> : v}</dd>
          </div>
        ))}
        {asset.file && (
          <>
            <dt>Dosya</dt>
            <dd>
              <button
                type="button"
                className="link"
                onClick={() => {
                  const bin = atob(asset.file!.dataB64);
                  const bytes = new Uint8Array(bin.length);
                  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
                  downloadBlob(asset.file!.name, bytes, asset.file!.mime || 'application/octet-stream');
                }}
              >
                {asset.file.name} dosyasını indir
              </button>
            </dd>
          </>
        )}
      </dl>
    </article>
  );
}
