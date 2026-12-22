/**
 * Ortak arayüz parçaları; Bölüm 3.1 arayüz kurallarını Figma görünümüyle uygular:
 * AK-03 görünür etiket ve "(zorunlu)", AK-04 alan hatası "✕" ve kırmızı çerçeve, işlem hatası sayfa üstünde,
 * AK-05 aşama metni + ilerleme çubuğu ve devre dışı düğme, AK-06 durum metinle ve ekran okuyucuya duyurulur,
 * AK-07 onay penceresi (Esc kapatır).
 */
import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type InputHTMLAttributes,
  type ReactNode,
  type SelectHTMLAttributes,
} from 'react';
import { STATE_LABELS } from '@dm/shared';
import { errorText } from './api';
import { IconCheck } from './icons';

type FieldProps = {
  label: string;
  required?: boolean;
  error?: string | null;
  hint?: string;
  className?: string;
} & Omit<InputHTMLAttributes<HTMLInputElement>, 'className'>;

export function Field(props: FieldProps) {
  const { label, required, error, hint, className, ...rest } = props;
  const id = useId();
  return (
    <div className={`field${error ? ' field--error' : ''}${className ? ` ${className}` : ''}`}>
      <label htmlFor={id}>
        {label} {required && <span className="req">(zorunlu)</span>}
      </label>
      <input
        id={id}
        required={required}
        aria-invalid={!!error}
        aria-describedby={error ? `${id}-e` : hint ? `${id}-h` : undefined}
        {...rest}
      />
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

export function TextArea(props: {
  label: string;
  required?: boolean;
  value: string;
  onChange(v: string): void;
  rows?: number;
  hint?: string;
  error?: string | null;
  className?: string;
}) {
  const id = useId();
  return (
    <div className={`field${props.error ? ' field--error' : ''}${props.className ? ` ${props.className}` : ''}`}>
      <label htmlFor={id}>
        {props.label} {props.required && <span className="req">(zorunlu)</span>}
      </label>
      <textarea
        id={id}
        rows={props.rows ?? 3}
        required={props.required}
        value={props.value}
        onChange={(e) => props.onChange(e.target.value)}
        aria-invalid={!!props.error}
        aria-describedby={props.error ? `${id}-e` : props.hint ? `${id}-h` : undefined}
      />
      {props.hint && !props.error && (
        <small id={`${id}-h`} className="hint">
          {props.hint}
        </small>
      )}
      {props.error && (
        <small id={`${id}-e`} className="field-error" role="alert">
          ✕ {props.error}
        </small>
      )}
    </div>
  );
}

export function Select(
  props: { label: string; required?: boolean; options: { value: string; label: string }[]; className?: string } & Omit<
    SelectHTMLAttributes<HTMLSelectElement>,
    'className'
  >,
) {
  const { label, required, options, className, ...rest } = props;
  const id = useId();
  return (
    <div className={`field${className ? ` ${className}` : ''}`}>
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
export function Notice({
  kind,
  title,
  children,
  compact,
}: {
  kind: 'error' | 'info' | 'success' | 'warning';
  title?: string;
  children?: ReactNode;
  compact?: boolean;
}) {
  if (!children && !title) return null;
  const icon = kind === 'success' ? <IconCheck /> : kind === 'info' ? 'i' : '!';
  return (
    <div className={`notice notice--${kind}${compact ? ' notice--compact' : ''}`} role={kind === 'error' ? 'alert' : 'status'}>
      <span className="ic" aria-hidden="true">
        {icon}
      </span>
      <div className="body">
        {title && <strong>{title}</strong>}
        {children}
      </div>
    </div>
  );
}

export type Tone = 'neutral' | 'ok' | 'warn' | 'danger' | 'info';

const STATE_TONES: Record<string, Tone> = {
  TASLAK: 'warn',
  HAZIR: 'ok',
  ONAY_SURECINDE: 'warn',
  TALEBE_ACIK: 'danger',
  SURUYOR: 'warn',
  SURE_DOLDU: 'danger',
  BELGEYLE_ACILDI: 'danger',
  SAHIP_IPTAL: 'neutral',
  INCELEMEDE: 'warn',
  ONAYLANDI: 'ok',
  REDDEDILDI: 'danger',
  YOK: 'neutral',
  AKTIF: 'ok',
  GERI_ALINDI: 'neutral',
  DAGITIM_BEKLIYOR: 'warn',
  DAGITILDI: 'ok',
  GECERSIZ: 'danger',
  PARCA_BEKLIYOR: 'info',
  ERISIME_HAZIR: 'ok',
  IPTAL: 'danger',
};

export function Badge({ tone, children }: { tone: Tone; children: ReactNode }) {
  return <span className={`badge badge--${tone}`}>{children}</span>;
}

/** Durum etiketi: renk + metin (durum yalnız renkle verilmez) */
export function StateBadge({ state, label }: { state: string; label?: string }) {
  return <Badge tone={STATE_TONES[state] ?? 'neutral'}>{label ?? STATE_LABELS[state] ?? state}</Badge>;
}

/** İlerleme çubuğu ve aşama metni ("Şifreleniyor… %60") */
export function Progress({ text, value }: { text: string; value?: number }) {
  const pct = value === undefined ? undefined : Math.max(0, Math.min(100, Math.round(value)));
  return (
    <div className="progress" role="status" aria-live="polite">
      <div className="bar" role="progressbar" aria-label={text} aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct}>
        <div style={{ width: `${pct ?? 15}%` }} />
      </div>
      <div className="progress-text">
        {text}
        {pct !== undefined && ` %${pct}`}
      </div>
    </div>
  );
}

/** Sayfa başlığı: başlık, alt başlık ve sağda durum rozeti (AK-05: kasa durumu her sahip sayfasında görünür) */
export function PageHeader({ title, subtitle, side, back }: { title: ReactNode; subtitle?: ReactNode; side?: ReactNode; back?: ReactNode }) {
  return (
    <div className="page-head">
      <div className="grow">
        {back}
        <h1>{title}</h1>
        {subtitle && <p>{subtitle}</p>}
      </div>
      {side && <div className="head-side">{side}</div>}
    </div>
  );
}

export function Stat({ value, label }: { value: ReactNode; label: string }) {
  return (
    <div className="stat">
      <strong>{value}</strong>
      <span>{label}</span>
    </div>
  );
}

export function Loading({ children = 'Yükleniyor…' }: { children?: ReactNode }) {
  return (
    <p role="status" className="loading">
      {children}
    </p>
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
export function ConfirmDialog(props: {
  title: string;
  children: ReactNode;
  confirmText: string;
  danger?: boolean;
  onConfirm(): void;
  onCancel(): void;
}) {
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

/** Etiketli onay kutusu; hata metni altında gösterilir */
export function Check({ label, checked, onChange, error, disabled }: { label: ReactNode; checked: boolean; onChange(v: boolean): void; error?: string | null; disabled?: boolean }) {
  const id = useId();
  return (
    <>
      <div className={`check${error ? ' field--error' : ''}`}>
        <input id={id} type="checkbox" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} aria-invalid={!!error} aria-describedby={error ? `${id}-e` : undefined} />
        <label htmlFor={id}>{label}</label>
      </div>
      {error && (
        <p className="field-error" role="alert" id={`${id}-e`} style={{ marginTop: '-0.5rem' }}>
          ✕ {error}
        </p>
      )}
    </>
  );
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
