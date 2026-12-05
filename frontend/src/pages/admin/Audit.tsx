/** Denetim günlüğü (UC-12): tarih, olay türü ve kasa numarasına göre süzme; sayfa başına 50 kayıt; salt okunur. */
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { AuditEvent, formatDateTr, type AuditPage as AuditPageDto } from '@dm/shared';
import { get, errorText } from '../../api';
import { Field, Notice, Select } from '../../ui';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function AuditPage() {
  const [filters, setFilters] = useState({ from: '', to: '', event: '', vaultId: '' });
  const [applied, setApplied] = useState(filters);
  const [page, setPage] = useState(1);
  const [data, setData] = useState<AuditPageDto | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const vaultErr = filters.vaultId && !UUID_RE.test(filters.vaultId) ? 'Kasa numarası UUID biçiminde olmalıdır.' : null;

  const load = useCallback(async () => {
    const q = new URLSearchParams();
    if (applied.from) q.set('from', new Date(applied.from).toISOString());
    if (applied.to) q.set('to', new Date(applied.to).toISOString());
    if (applied.event) q.set('event', applied.event);
    if (applied.vaultId) q.set('vaultId', applied.vaultId);
    q.set('page', String(page));
    try {
      setData(await get<AuditPageDto>(`/admin/audit?${q.toString()}`));
      setErr(null);
    } catch (e) {
      setErr(errorText(e));
    }
  }, [applied, page]);
  useEffect(() => {
    void load();
  }, [load]);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (vaultErr) return;
    setPage(1);
    setApplied(filters);
  };
  const pages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;

  return (
    <>
      <h1>Denetim günlüğü</h1>
      <form className="card" onSubmit={submit} noValidate>
        <div className="grid">
          <Field label="Başlangıç" type="datetime-local" value={filters.from} onChange={(e) => setFilters({ ...filters, from: e.target.value })} />
          <Field label="Bitiş" type="datetime-local" value={filters.to} onChange={(e) => setFilters({ ...filters, to: e.target.value })} />
          <Select
            label="Olay türü"
            value={filters.event}
            onChange={(e) => setFilters({ ...filters, event: e.target.value })}
            options={[{ value: '', label: 'Tümü' }, ...Object.values(AuditEvent).map((v) => ({ value: v, label: v }))]}
          />
          <Field label="Kasa numarası" value={filters.vaultId} onChange={(e) => setFilters({ ...filters, vaultId: e.target.value.trim() })} error={vaultErr} />
        </div>
        <div className="actions">
          <button type="submit">Süz</button>
        </div>
      </form>
      <Notice kind="error">{err}</Notice>
      {data && (
        <>
          <p role="status" className="small muted">
            Toplam {data.total} kayıt · Sayfa {data.page}/{pages}
          </p>
          <div className="table-wrap card">
            <table>
              <thead>
                <tr>
                  <th>Zaman</th>
                  <th>Olay</th>
                  <th>Aktör</th>
                  <th>Kasa</th>
                  <th>Sonuç</th>
                  <th>Ret kodu</th>
                </tr>
              </thead>
              <tbody>
                {data.items.map((i) => (
                  <tr key={i.id}>
                    <td>{formatDateTr(new Date(i.at))}</td>
                    <td>{i.event}</td>
                    <td>
                      {i.actorRole}
                      {i.actorId && <div className="mono small">{i.actorId.slice(0, 8)}</div>}
                    </td>
                    <td className="mono small">{i.vaultId ? i.vaultId.slice(0, 8).toUpperCase() : '—'}</td>
                    <td>{i.result}</td>
                    <td>{i.reason ?? '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="actions">
            <button type="button" className="secondary" disabled={page <= 1} onClick={() => setPage(page - 1)}>
              Önceki
            </button>
            <button type="button" className="secondary" disabled={page >= pages} onClick={() => setPage(page + 1)}>
              Sonraki
            </button>
          </div>
        </>
      )}
    </>
  );
}
