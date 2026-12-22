/**
 * Anahtar parçası gir (Figma 09, UC-11, Şekil 3.6). Kod bir kez girilir; kart tarayıcıda okunur ve denetlenir (yanlış
 * kasa, eski sürüm, atanmamış indeks). Parça, o kasada henüz sunulmamış HER açık talep için o talebin açık anahtarıyla
 * ayrı ayrı RSA-OAEP şifrelenip gönderilir. Kasa içeriği bu sayfada hiçbir biçimde gösterilmez.
 */
import { useRef, useState, type FormEvent } from 'react';
import { commitShare, encryptShareForClaim, parseShareCard } from '@dm/crypto';
import type { ClaimDto, PortalTrusteeClaim } from '@dm/shared';
import { errorText, post } from '../../api';
import { Badge, Field, Loading, Notice, PageHeader, Progress, useTask } from '../../ui';
import { usePortal } from './Heir';

/** Kart dosyasından yalnız parça kodunu çıkarır (kod yoksa metnin tamamı denetime gider) */
function extractCode(text: string): string {
  return /DM1-[^\s]+/.exec(text)?.[0] ?? text.trim();
}

const isPending = (c: PortalTrusteeClaim) => c.state === 'PARCA_BEKLIYOR' && c.indices.some((i) => !c.submittedIndices.includes(i));

interface Outcome {
  sent: number;
  ready: number;
  failed: string[];
}

function SubmitForm({ claims, onDone }: { claims: PortalTrusteeClaim[]; onDone(o: Outcome): void }) {
  const [text, setText] = useState('');
  const [fieldErr, setFieldErr] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const task = useTask();

  const submit = (e: FormEvent) => {
    e.preventDefault();
    setFieldErr(null);
    let card: ReturnType<typeof parseShareCard>;
    try {
      card = parseShareCard(text);
    } catch (err) {
      setFieldErr(`${(err as Error).message} Kodu kartından yeniden kopyala.`);
      return;
    }
    const mine = claims.filter((c) => c.shortId === card.vaultShortId);
    if (!mine.length) return setFieldErr('Bu kodun kasası için parça bekleyen açık talep yok.');
    const current = mine.filter((c) => c.keyVersion === card.version);
    if (!current.length) return setFieldErr(`Bu kart eski bir anahtar sürümüne ait (sürüm ${card.version}). Güncel kartını kullan.`);
    if (!current.some((c) => c.indices.includes(card.index))) return setFieldErr('Bu parça sana atanmamış. Kendi kartını kullan.');
    const targets = current.filter((c) => c.state === 'PARCA_BEKLIYOR' && !c.submittedIndices.includes(card.index));
    if (!targets.length) return setFieldErr('Bu parça açık taleplerin hepsine zaten iletildi.');

    void task.run(async (step) => {
      const commitment = await commitShare(card.share);
      const out: Outcome = { sent: 0, ready: 0, failed: [] };
      for (const [i, c] of targets.entries()) {
        step(targets.length > 1 ? `Parça ${i + 1}. talep için şifrelenip gönderiliyor…` : 'Parça şifrelenip gönderiliyor…', ((i + 0.5) / targets.length) * 100);
        try {
          const encryptedShare = await encryptShareForClaim(card.share, c.publicKey);
          const r = await post<ClaimDto>(`/claims/${c.claimId}/submissions`, { index: card.index, keyVersion: card.version, commitment, encryptedShare });
          out.sent++;
          if (r.state === 'ERISIME_HAZIR') out.ready++;
        } catch (err) {
          // Bir talepteki hata diğerlerini engellemez
          out.failed.push(errorText(err));
        }
      }
      if (!out.failed.length) setText('');
      onDone(out);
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
          hint="Kodu bir kez gir; kasadaki bütün açık taleplere ayrı ayrı şifrelenip iletilir. Kart dosyasını da yükleyebilirsin."
        />
        <input
          ref={fileRef}
          type="file"
          accept=".txt,text/plain"
          className="sr-only"
          tabIndex={-1}
          aria-hidden="true"
          onChange={async (e) => {
            const input = e.target;
            const f = input.files?.[0];
            if (f) {
              setText(extractCode(await f.text()));
              setFieldErr(null);
            }
            input.value = '';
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
  const [result, setResult] = useState<Outcome | null>(null);

  const claims = data?.trustee ?? [];
  const byVault = [...new Set(claims.map((c) => c.vaultId))].map((id) => claims.filter((c) => c.vaultId === id));

  return (
    <>
      <PageHeader title="Anahtar Parçası Sun" subtitle="Sana verilen parça kartındaki kodu bir kez gir." />
      <Notice kind="error">{error}</Notice>
      {!data && !error && <Loading />}
      {data && claims.length === 0 && (
        <Notice kind="info">Parçanı bekleyen açık talep yok. Kasa açıldıysa mirasçının talep oluşturması gerekir; talep oluştuğunda e-posta alırsın.</Notice>
      )}

      {byVault.length > 0 && (
        <section className="card card--tight" aria-label="Açık talepler">
          <ul className="list">
            {byVault.map((list) => {
              const waiting = list.filter(isPending).length;
              const collecting = list.some((c) => c.state === 'PARCA_BEKLIYOR');
              return (
                <li key={list[0].vaultId} className="list-row">
                  <div className="main">
                    <div className="title" style={{ fontWeight: 600 }}>
                      {list[0].ownerEmail} kasası
                    </div>
                    <div className="sub">
                      Kasa {list[0].shortId} · {list.length} açık talep · Toplanan parça: {list.map((c) => `${c.count} / ${c.k}`).join(', ')}
                    </div>
                  </div>
                  <div className="side">
                    {waiting ? <Badge tone="info">{waiting} talep parçanı bekliyor</Badge> : <Badge tone="ok">{collecting ? 'Parçan sunuldu' : 'Eşik sağlandı'}</Badge>}
                  </div>
                </li>
              );
            })}
          </ul>
        </section>
      )}

      {claims.some(isPending) && (
        <SubmitForm
          claims={claims}
          onDone={(o) => {
            setResult(o);
            void reload();
          }}
        />
      )}
      {result && result.sent > 0 && (
        <Notice kind="success">
          Parçan {result.sent} talebe iletildi.{result.ready > 0 && ` ${result.ready} talepte eşik sağlandı ve kasa mirasçıya açıldı.`}
        </Notice>
      )}
      {result && result.failed.length > 0 && (
        <Notice kind="error" title={`${result.failed.length} talebe iletilemedi`}>
          {[...new Set(result.failed)].join(' ')}
        </Notice>
      )}
      {data && claims.length > 0 && !claims.some(isPending) && !result && <p className="footnote">Tüm açık talepler için parçanı sundun. Teşekkürler.</p>}
    </>
  );
}
