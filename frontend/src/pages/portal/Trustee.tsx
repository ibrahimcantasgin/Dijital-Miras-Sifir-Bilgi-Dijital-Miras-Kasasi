/**
 * Güvenilir kişinin parça sunması (UC-11, Şekil 3.6). Kart tarayıcıda okunur ve denetlenir (yanlış kasa, eski sürüm,
 * atanmamış indeks, tekrar); parça talep açık anahtarıyla RSA-OAEP şifrelenip taahhüt özetiyle gönderilir.
 */
import { useState, type FormEvent } from 'react';
import { commitShare, encryptShareForClaim, parseShareCard } from '@dm/crypto';
import type { ClaimDto, PortalTrusteeClaim } from '@dm/shared';
import { post } from '../../api';
import { Field, Notice, Progress, StateBadge, TextArea, useTask } from '../../ui';
import { usePortal } from './Heir';

function SubmitForm({ c, onDone }: { c: PortalTrusteeClaim; onDone(msg: string): void }) {
  const [text, setText] = useState('');
  const [fieldErr, setFieldErr] = useState<string | null>(null);
  const task = useTask();

  const submit = (e: FormEvent) => {
    e.preventDefault();
    setFieldErr(null);
    let card;
    try {
      card = parseShareCard(text);
    } catch (err) {
      setFieldErr((err as Error).message + ' Kartı yeniden kopyalayın.');
      return;
    }
    if (card.vaultShortId !== c.shortId) return setFieldErr(`Bu kart başka bir kasaya ait (${card.vaultShortId}). Bu talep ${c.shortId} kasası içindir.`);
    if (card.version !== c.keyVersion) return setFieldErr(`Bu kart eski bir anahtar sürümüne ait (sürüm ${card.version}). Kasa sahibinden güncel kartı isteyin.`);
    if (!c.indices.includes(card.index)) return setFieldErr('Bu parça size atanmamış. Kendi kartınızı kullanın.');
    if (c.submittedIndices.includes(card.index)) return setFieldErr('Bu parça bu talep için zaten sunuldu.');
    void task.run(async (step) => {
      step('Parça talep anahtarıyla şifreleniyor…', 40);
      const [commitment, encryptedShare] = await Promise.all([commitShare(card.share), encryptShareForClaim(card.share, c.publicKey)]);
      step('Gönderiliyor…', 80);
      const r = await post<ClaimDto>(`/claims/${c.claimId}/submissions`, { index: card.index, keyVersion: card.version, commitment, encryptedShare });
      setText('');
      onDone(`Parçanız kabul edildi (${r.count}/${r.k}).`);
    });
  };

  return (
    <form onSubmit={submit} noValidate>
      <Notice kind="error">{task.error}</Notice>
      <TextArea label="Parça kodu veya kart metni" required rows={5} value={text} onChange={setText} error={fieldErr} hint="DM1- ile başlayan kodu yapıştırın veya kart dosyasını seçin." />
      <Field
        label="Kart dosyası"
        type="file"
        accept=".txt,text/plain"
        onChange={async (e) => {
          const f = e.target.files?.[0];
          if (f) setText(await f.text());
        }}
      />
      {task.busy && <Progress text={task.busy.text} value={task.busy.value} />}
      <div className="actions">
        <button type="submit" disabled={!!task.busy || !text.trim()}>
          Parçayı sun
        </button>
      </div>
    </form>
  );
}

export function TrusteeClaimsPage() {
  const { data, error, reload } = usePortal();
  const [msg, setMsg] = useState<string | null>(null);
  return (
    <>
      <h1>Açık talepler</h1>
      <Notice kind="error">{error}</Notice>
      <Notice kind="success">{msg}</Notice>
      {data?.trustee.length === 0 && <Notice kind="info">Parça sunmanızı bekleyen açık talep yok.</Notice>}
      {data?.trustee.map((c) => {
        const remaining = c.indices.filter((i) => !c.submittedIndices.includes(i));
        return (
          <div className="card" key={c.claimId}>
            <div className="row">
              <h2 style={{ margin: 0 }} className="mono">
                {c.shortId}
              </h2>
              <StateBadge state={c.state} />
            </div>
            <p className="small">
              Kasa sahibi: <span style={{ overflowWrap: 'anywhere' }}>{c.ownerEmail}</span> · Anahtar sürümü {c.keyVersion} · Toplanan parça {c.count}/{c.k}
            </p>
            {remaining.length === 0 ? (
              <Notice kind="success">Bu talep için parçanızı sundunuz. Teşekkürler.</Notice>
            ) : c.state !== 'PARCA_BEKLIYOR' ? (
              <p className="muted">Talep yeterli parçaya ulaştı; yeni parça gerekmiyor.</p>
            ) : (
              <SubmitForm
                c={c}
                onDone={(m) => {
                  setMsg(m);
                  void reload();
                }}
              />
            )}
          </div>
        );
      })}
    </>
  );
}
