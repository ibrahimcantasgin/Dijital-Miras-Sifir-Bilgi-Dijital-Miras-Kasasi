/**
 * Ortak arayüz parçaları; Bölüm 3.1 arayüz kurallarını uygular:
 * AK-03 görünür etiket ve "(zorunlu)", AK-04 alan hatası "✕" ve kırmızı çerçeve, işlem hatası sayfa üstünde,
 * AK-05 aşama metni + ilerleme çubuğu ve devre dışı düğme, AK-06 durum metinle ve ekran okuyucuya duyurulur,
 * AK-07 onay penceresi (Esc kapatır).
 */
import { useCallback, useEffect, useId, useRef, useState, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes } from 'react';
import { STATE_LABELS } from '@dm/shared';
import { errorText } from './api';

export function Field(
  props: { label: string; required?: boolean; error?: string | null; hint?: string } & InputHTMLAttributes<HTMLInputElement>,
) {
  const { label, required, error, hint, ...rest } = props;
  const id = useId();
  return (
    <div className={`field${error ? ' field--error' : ''}`}>
      <label htmlFor={id}>
        {label} {required && <span className="req">(zorunlu)</span>}
      </label>
      <input id={id} required={required} aria-invalid={!!error} aria-describedby={error ? `${id}-e` : hint ? `${id}-h` : undefined} {...rest} />
      {hint && !error && (
        <small id={`${id}-h`} className="hint">
          {hint}
        </small>
      )}
      {error && (
        <small id={`${id}-e`} className="field-error" role="alert">
          ✕ {error}
        </small>
      )}
    </div>
  );
}

export function TextArea(props: { label: string; required?: boolean; value: string; onChange(v: string): void; rows?: number; hint?: string; error?: string | null }) {
  const id = useId();
  return (
    <div className={`field${props.error ? ' field--error' : ''}`}>
      <label htmlFor={id}>
        {props.label} {props.required && <span className="req">(zorunlu)</span>}
      </label>
      <textarea id={id} rows={props.rows ?? 4} required={props.required} value={props.value} onChange={(e) => props.onChange(e.target.value)} aria-invalid={!!props.error} />
      {props.hint && !props.error && <small className="hint">{props.hint}</small>}
      {props.error && (
        <small className="field-error" role="alert">
          ✕ {props.error}
        </small>
      )}
    </div>
  );
}

export function Select(props: { label: string; required?: boolean; options: { value: string; label: string }[] } & SelectHTMLAttributes<HTMLSelectElement>) {
  const { label, required, options, ...rest } = props;
  const id = useId();
  return (
    <div className="field">
      <label htmlFor={id}>
        {label} {required && <span className="req">(zorunlu)</span>}
      </label>
      <select id={id} required={required} {...rest}>
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </div>
  );
}

/** İşlem hatası / bilgi kutusu. role=alert veya status ile ekran okuyucuya duyurulur. */
export function Notice({ kind, children }: { kind: 'error' | 'info' | 'success' | 'warning'; children: ReactNode }) {
  if (!children) return null;
  const icon = { error: '✕', info: 'ℹ', success: '✓', warning: '!' }[kind];
  return (
    <div className={`notice notice--${kind}`} role={kind === 'error' ? 'alert' : 'status'}>
      <span aria-hidden="true">{icon}</span> {children}
    </div>
  );
}

/** Durum etiketi: renk + metin (durum yalnız renkle verilmez) */
export function StateBadge({ state }: { state: string }) {
  return <span className={`badge badge--${state.toLowerCase()}`}>{STATE_LABELS[state] ?? state}</span>;
}

export function Progress({ text, value }: { text: string; value?: number }) {
  return (
    <div className="progress" role="status" aria-live="polite">
      <div className="progress-text">{text}</div>
      <progress max={100} value={value} aria-label={text} />
    </div>
  );
}

/**
 * Uzun işlemler için durum yöneticisi: aşama metni, ilerleme ve hata.
 * run(): adım fonksiyonu ilerlemeyi step('metin', yüzde) ile bildirir.
 */
export function useTask() {
  const [busy, setBusy] = useState<{ text: string; value?: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const run = useCallback(async <T,>(fn: (step: (text: string, value?: number) => void) => Promise<T>): Promise<T | undefined> => {
    setError(null);
    setBusy({ text: 'İşleniyor…' });
    try {
      return await fn((text, value) => setBusy({ text, value }));
    } catch (e) {
      setError(errorText(e));
      return undefined;
    } finally {
      setBusy(null);
    }
  }, []);
  return { busy, error, setError, run };
}

/** AK-07 onay penceresi; Esc kapatır, odak pencere içinde başlar */
export function ConfirmDialog(props: { title: string; children: ReactNode; confirmText: string; danger?: boolean; onConfirm(): void; onCancel(): void }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    ref.current?.querySelector<HTMLElement>('button')?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') props.onCancel();
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
      prev?.focus();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const titleId = useId();
  return (
    <div className="modal-backdrop">
      <div className="modal" role="dialog" aria-modal="true" aria-labelledby={titleId} ref={ref}>
        <h2 id={titleId}>{props.title}</h2>
        <div className="modal-body">{props.children}</div>
        <div className="actions">
          <button type="button" className="secondary" onClick={props.onCancel}>
            Vazgeç
          </button>
          <button type="button" className={props.danger ? 'danger' : ''} onClick={props.onConfirm}>
            {props.confirmText}
          </button>
        </div>
      </div>
    </div>
  );
}

/** Onay gerektiren işlem için kısa yol */
export function useConfirm() {
  const [pending, setPending] = useState<null | { title: string; body: ReactNode; confirmText: string; danger?: boolean; action(): void }>(null);
  const dialog = pending ? (
    <ConfirmDialog
      title={pending.title}
      confirmText={pending.confirmText}
      danger={pending.danger}
      onCancel={() => setPending(null)}
      onConfirm={() => {
        const a = pending.action;
        setPending(null);
        a();
      }}
    >
      {pending.body}
    </ConfirmDialog>
  ) : null;
  return { ask: setPending, dialog };
}

export function LegalNotice() {
  return (
    <p className="legal" role="note">
      Dijital Miras bir vasiyetname yerine geçmez, resmi ölüm tespiti yapmaz ve mirasçılık belgesi düzenlemez.
    </p>
  );
}

/** Metni dosya olarak indirir (parça kartı, belge) */
export function downloadBlob(name: string, data: BlobPart, mime = 'text/plain;charset=utf-8') {
  const url = URL.createObjectURL(new Blob([data], { type: mime }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
