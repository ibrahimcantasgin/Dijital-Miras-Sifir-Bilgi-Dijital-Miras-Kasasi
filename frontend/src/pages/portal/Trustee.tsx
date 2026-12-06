/**
 * Anahtar parçası sun (Figma 09, UC-11, Şekil 3.6). Kart tarayıcıda okunur ve denetlenir (yanlış kasa, eski sürüm,
 * atanmamış indeks, tekrar); parça talep açık anahtarıyla RSA-OAEP şifrelenip taahhüt özetiyle gönderilir.
 */
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { commitShare, encryptShareForClaim, parseShareCard } from '@dm/crypto';
import type { ClaimDto, PortalTrusteeClaim } from '@dm/shared';
import { post } from '../../api';
import { IconCheck } from '../../icons';
import { Badge, Field, Loading, Notice, PageHeader, Progress, useTask } from '../../ui';
import { usePortal } from './Heir';

/** Kart dosyasından yalnız parça kodunu çıkarır (kod yoksa metnin tamamı denetime gider) */
function extractCode(text: string): string {
  return /DM1-[^\s]+/.exec(text)?.[0] ?? text.trim();
}

function SubmitForm({ c, onDone }: { c: PortalTrusteeClaim; onDone(r: ClaimDto): void }) {
  const [text, setText] = useState('');
  const [fieldErr, setFieldErr] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const task = useTask();

  const submit = (e: FormEvent) => {
    e.preventDefault();
    setFieldErr(null);
    let card;
    try {
      card = parseShareCard(text);
    } catch (err) {
      setFieldErr(`${(err as Error).message} Kodu kartından yeniden kopyala.`);
      return;
    }
    if (card.vaultShortId !== c.shortId) return setFieldErr('Bu kod seçilen talebin kasasına ait değil.');
    if (card.version !== c.keyVersion)
      return setFieldErr(`Bu kart eski bir anahtar sürümüne ait (sürüm ${card.version}). Kasa sahibinden güncel kartı iste.`);
    if (!c.indices.includes(card.index)) return setFieldErr('Bu parça sana atanmamış. Kendi kartını kullan.');
    if (c.submittedIndices.includes(card.index)) return setFieldErr('Bu parça bu talep için zaten sunuldu.');
    void task.run(async (step) => {
      step('Parça talep anahtarıyla şifreleniyor…', 40);
      const [commitment, encryptedShare] = await Promise.all([commitShare(card.share), encryptShareForClaim(card.share, c.publicKey)]);
      step('Gönderiliyor…', 80);
      const r = await post<ClaimDto>(`/claims/${c.claimId}/submissions`, { index: card.index, keyVersion: card.version, commitment, encryptedShare });
      setText('');
      onDone(r);
    });
  };

  return (
    <section className="card" aria-labelledby="parca-kodu">
      <h2 id="parca-kodu" style={{ marginBottom: '0.8rem' }}>
        Parça kodu
      </h2>
      <form onSubmit={submit} noValidate>
        <Notice kind="error" compact>
          {task.error}
        </Notice>
        <Field
          label="Kod"
          required
          autoComplete="off"
          spellCheck={false}
          className="mono-input"
          placeholder="DM1-…"
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            setFieldErr(null);
          }}
          error={fieldErr}
          hint="Kartındaki DM1- ile başlayan kodu yapıştır veya kart dosyasını yükle."
        />
        <input
          ref={fileRef}
          type="file"
          accept=".txt,text/plain"
          className="sr-only"
          tabIndex={-1}
          aria-hidden="true"
          onChange={async (e) => {
            const f = e.target.files?.[0];
            if (f) {
              setText(extractCode(await f.text()));
              setFieldErr(null);
            }
            e.target.value = '';
          }}
        />
        {task.busy && <Progress text={task.busy.text} value={task.busy.value} />}
        <div className="actions">
          <button type="submit" disabled={!!task.busy || !text.trim()}>
            Parçayı Sun
          </button>
          <button type="button" className="secondary" onClick={() => fileRef.current?.click()} disabled={!!task.busy}>
            Dosyadan yükle
          </button>
        </div>
      </form>
    </section>
  );
}

export function TrusteeClaimsPage() {
  const { data, error, reload } = usePortal();
  const [selected, setSelected] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);

  const claims = data?.trustee ?? [];
  const pending = (c: PortalTrusteeClaim) => c.state === 'PARCA_BEKLIYOR' && c.indices.some((i) => !c.submittedIndices.includes(i));
  // İlk bekleyen talep otomatik seçilir
  useEffect(() => {
    if (!selected && data) setSelected(data.trustee.find(pending)?.claimId ?? null);
  }, [data, selected]);
  const sel = claims.find((c) => c.claimId === selected) ?? null;

  return (
    <>
      <PageHeader title="Anahtar Parçası Sun" subtitle="Sana verilen parça kartındaki kodu gir." />
      <Notice kind="error">{error}</Notice>
      {!data && !error && <Loading />}
      {data && claims.length === 0 && <Notice kind="info">Parça sunmanı bekleyen açık talep yok. Bir mirasçı talep oluşturduğunda e-posta alırsın.</Notice>}

      {claims.length > 0 && (
        <section className="card card--tight" aria-label="Açık talepler">
          <ul className="list" role="radiogroup" aria-label="Talep seç">
            {claims.map((c) => {
              const can = pending(c);
              const isSel = c.claimId === selected;
              return (
                <li
                  key={c.claimId}
                  className={`list-row${can ? ' selectable' : ''}`}
                  role="radio"
                  aria-checked={isSel}
                  aria-disabled={!can}
                  tabIndex={can ? 0 : -1}
                  onClick={() => {
                    if (!can) return;
                    setSelected(c.claimId);
                    setMsg(null);
                  }}
                  onKeyDown={(e) => {
                    if (can && (e.key === 'Enter' || e.key === ' ')) {
                      e.preventDefault();
                      setSelected(c.claimId);
                      setMsg(null);
                    }
                  }}
                >
                  <span className={`check-circle${isSel || !can ? '' : ' off'}`} aria-hidden="true">
                    <IconCheck />
                  </span>
                  <div className="main">
                    <div className="title" style={{ fontWeight: 600 }}>
                      {c.ownerEmail} kasası
                    </div>
                    <div className="sub">
                      Kasa {c.shortId} · Toplanan parça {c.count} / {c.k}
                    </div>
                  </div>
                  <div className="side">
                    {!can ? (
                      <Badge tone="ok">{c.state === 'PARCA_BEKLIYOR' ? 'Parçan sunuldu' : 'Eşik sağlandı'}</Badge>
                    ) : isSel ? (
                      <Badge tone="info">Seçildi</Badge>
                    ) : (
                      <span className="muted small">Seç</span>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        </section>
      )}

      {sel && pending(sel) && (
        <SubmitForm
          key={sel.claimId}
          c={sel}
          onDone={(r) => {
            setMsg(`Parçan alındı. Talep: ${r.count} / ${r.k}`);
            void reload();
          }}
        />
      )}
      <Notice kind="success">{msg}</Notice>
      {data && claims.length > 0 && !claims.some(pending) && !msg && (
        <p className="footnote">Tüm açık talepler için parçanı sundun. Teşekkürler.</p>
      )}
    </>
  );
}
