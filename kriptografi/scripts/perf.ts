/**
 * Performans betiği (NFR-5.1.1–5.1.2, BK-04, BK-07).
 * 10 KB metin ve 1 MB dosya için 30 ölçüm (ısınma hariç); medyan ve p95 raporlanır.
 * Hedef: tek varlık şifreleme/çözme p95 < 500 ms; Argon2id türetme ≤ 2 sn (ayrı raporlanır).
 * Tarayıcıda aynı ölçüm için web arayüzündeki "Performans" geliştirici sayfası bu fonksiyonu kullanır.
 */
import {
  combineShares,
  decryptAsset,
  deriveForAccount,
  encryptAsset,
  generateVaultKey,
  splitKey,
  toB64,
  type AssetPlain,
} from '../src/index.js';

const RUNS = 30;
const WARMUP = 3;

function stats(samples: number[]) {
  const s = [...samples].sort((a, b) => a - b);
  const q = (p: number) => s[Math.min(s.length - 1, Math.ceil(p * s.length) - 1)];
  return { median: q(0.5).toFixed(1), p95: q(0.95).toFixed(1), max: s[s.length - 1].toFixed(1) };
}

async function measure(fn: () => Promise<unknown>, runs = RUNS): Promise<number[]> {
  for (let i = 0; i < WARMUP; i++) await fn();
  const out: number[] = [];
  for (let i = 0; i < runs; i++) {
    const t = performance.now();
    await fn();
    out.push(performance.now() - t);
  }
  return out;
}

async function main() {
  const key = await generateVaultKey();
  const text: AssetPlain = { type: 'NOT', title: '10 KB metin', fields: { not: 'ş'.repeat(5 * 1024) } };
  const file: AssetPlain = {
    type: 'BELGE',
    title: '1 MB dosya',
    fields: {},
    file: { name: 'belge.bin', mime: 'application/octet-stream', dataB64: toB64(crypto.getRandomValues(new Uint8Array(1000 * 1000))) },
  };
  const encText = await encryptAsset(text, key);
  const encFile = await encryptAsset(file, key);
  const shares = await splitKey(key, 10, 10);

  const rows: Record<string, ReturnType<typeof stats>> = {
    'şifreleme 10 KB': stats(await measure(() => encryptAsset(text, key))),
    'çözme 10 KB': stats(await measure(() => decryptAsset(encText, key))),
    'şifreleme 1 MB': stats(await measure(() => encryptAsset(file, key))),
    'çözme 1 MB': stats(await measure(() => decryptAsset(encFile, key))),
    'birleştirme K=10': stats(await measure(() => combineShares(shares))),
    'Argon2id türetme (m=64MiB,t=3)': stats(await measure(() => deriveForAccount('perf@ornek.com', 'performans-parolasi'), 5)),
  };
  console.table(rows);
}

main();
