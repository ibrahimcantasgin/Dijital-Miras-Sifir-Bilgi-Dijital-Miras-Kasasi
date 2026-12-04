import { describe, expect, it, beforeAll } from 'vitest';
import {
  combineShares,
  commitShare,
  decryptAsset,
  encodeShareCard,
  encodeShareCode,
  encryptAsset,
  exportKeyHex,
  generateVaultKey,
  parseShareCard,
  splitKey,
  setKdfParams,
  type Share,
} from '../src/index.js';
import vectors from '../test-vectors.json';

beforeAll(() => setKdfParams({ iterations: 1, memorySize: 1024, parallelism: 1 }));

function subsets<T>(arr: T[], size: number): T[][] {
  if (size === 0) return [[]];
  if (arr.length < size) return [];
  const [head, ...rest] = arr;
  return [...subsets(rest, size - 1).map((s) => [head, ...s]), ...subsets(rest, size)];
}

describe('Shamir eşik paylaşımı', () => {
  it('FR-4.4.1: geçersiz eşikler reddedilir', async () => {
    const key = await generateVaultKey();
    for (const [k, n] of [
      [1, 3],
      [4, 3],
      [3, 11],
    ]) {
      await expect(splitKey(key, k, n)).rejects.toMatchObject({ code: 'ESIK_GECERSIZ' });
    }
    await expect(splitKey(key, 2, 2)).resolves.toHaveLength(2);
    await expect(splitKey(key, 3, 5)).resolves.toHaveLength(5);
  });

  it('parça indeksleri 1..N', async () => {
    const shares = await splitKey(await generateVaultKey(), 3, 5);
    expect(shares.map((s) => s.index).sort()).toEqual([1, 2, 3, 4, 5]);
  });

  // FR-4.4.2 ve FR-4.4.3: N ≤ 6 için tüm K'lı alt kümeler anahtarı verir, tüm K−1'li alt kümeler vermez.
  for (let n = 2; n <= 6; n++) {
    for (let k = 2; k <= n; k++) {
      it(`FR-4.4.2/4.4.3: K=${k}, N=${n} — tüm K'lı alt kümeler açar, K−1'liler açamaz`, async () => {
        const key = await generateVaultKey();
        const hex = await exportKeyHex(key);
        const canary = await encryptAsset({ type: 'NOT', title: 'k', fields: { n: 'KANARYA' } }, key);
        const shares = await splitKey(key, k, n);
        for (const sub of subsets<Share>(shares, k)) {
          const rebuilt = await combineShares(sub);
          expect(await exportKeyHex(rebuilt)).toBe(hex);
        }
        if (k - 1 >= 2) {
          for (const sub of subsets<Share>(shares, k - 1)) {
            const wrong = await combineShares(sub);
            expect(await exportKeyHex(wrong)).not.toBe(hex);
            await expect(decryptAsset(canary, wrong)).rejects.toMatchObject({ code: 'COZME_BASARISIZ' });
          }
        }
      });
    }
  }

  it('FR-4.4.5: taahhüt özeti 64 onaltılık karakter ve yeniden hesaplananla aynı', async () => {
    const [s] = await splitKey(await generateVaultKey(), 2, 3);
    const c = await commitShare(s);
    expect(c).toMatch(/^[0-9a-f]{64}$/);
    expect(await commitShare(s.value)).toBe(c);
  });
});

describe('parça kartı (FR-4.4.6, FR-4.8.1)', () => {
  it('kart kasa kısa kimliği, sürüm ve indeksi gösterir ve geri okunur', async () => {
    const [s] = await splitKey(await generateVaultKey(), 2, 3);
    const card = encodeShareCard({ vaultShortId: 'a1b2c3d4', version: 2, index: s.index, share: s.value });
    expect(card).toContain('A1B2C3D4');
    expect(card).toContain('Anahtar sürümü    : 2');
    expect(card).toContain(`Parça indeksi     : ${s.index}`);
    expect(parseShareCard(card)).toEqual({ vaultShortId: 'A1B2C3D4', version: 2, index: s.index, share: s.value });
  });

  it('yalnız parça kodu da okunur; boşluk ve satır sonu yok sayılır', async () => {
    const [s] = await splitKey(await generateVaultKey(), 2, 3);
    const code = encodeShareCode({ vaultShortId: 'A1B2C3D4', version: 1, index: s.index, share: s.value });
    const spaced = code.slice(0, 20) + '\n  ' + code.slice(20);
    expect(parseShareCard(spaced).share).toBe(s.value);
  });

  it('yazım hatası ve tutarsız indeks reddedilir', async () => {
    const [s] = await splitKey(await generateVaultKey(), 2, 3);
    const code = encodeShareCode({ vaultShortId: 'A1B2C3D4', version: 1, index: s.index, share: s.value });
    const typo = code.replace(/-([0-9a-f])([0-9a-f]+)-([0-9a-f]{8})$/, (_m, a, b, c) => `-${a === '0' ? '1' : '0'}${b}-${c}`);
    expect(() => parseShareCard(typo)).toThrowError(/yazım hatası/);
    const wrongIdx = encodeShareCode({ vaultShortId: 'A1B2C3D4', version: 1, index: s.index === 1 ? 2 : 1, share: s.value });
    expect(() => parseShareCard(wrongIdx)).toThrowError(/tutarsız/);
    expect(() => parseShareCard('rastgele metin')).toThrowError(/okunamadı/);
  });
});

describe('test-vectors.json (sözleşme vektörleri)', () => {
  it('bilinen parçaların taahhüt özetleri ve kodları tutarlı; herhangi 3 parça anahtarı verir', async () => {
    for (const s of vectors.shares) {
      expect(await commitShare(s.value)).toBe(s.commitment);
      expect(parseShareCard(s.code)).toEqual({ vaultShortId: vectors.vaultShortId, version: 1, index: s.index, share: s.value });
    }
    for (const sub of subsets(vectors.shares, 3)) {
      expect(await exportKeyHex(await combineShares(sub.map((s) => s.value)))).toBe(vectors.vaultKeyHex);
    }
  });

  it('kanarya varlığı bilinen anahtarla çözülür', async () => {
    const key = await combineShares(vectors.shares.slice(0, 3).map((s) => s.value));
    const asset = await decryptAsset(vectors.encryptedCanaryAsset, key);
    expect(asset.fields.not).toContain(vectors.canary);
  });
});
