import { describe, expect, it, beforeAll } from 'vitest';
import {
  assetPayloadSize,
  decryptAsset,
  deriveForAccount,
  encryptAsset,
  fromB64,
  generateVaultKey,
  openText,
  sealText,
  setKdfParams,
  toB64,
  unwrapKey,
  wrapKey,
  exportKeyHex,
  type AssetPlain,
  CryptoError,
} from '../src/index.js';

beforeAll(() => setKdfParams({ iterations: 1, memorySize: 1024, parallelism: 1 }));

const sample: AssetPlain = {
  type: 'HESAP',
  title: 'E-posta hesabı',
  fields: { kullanici: 'ayse@ornek.com', parola: 'KANARYA-7Q2X-ŞĞÜ' },
};

describe('kasa anahtarı ve varlık şifreleme', () => {
  it('FR-4.2.2: varlık şifrelenir ve aynı anahtarla çözülür', async () => {
    const key = await generateVaultKey();
    const enc = await encryptAsset(sample, key);
    expect(atob(enc.blob)).not.toContain('KANARYA');
    expect(await decryptAsset(enc, key)).toEqual(sample);
  });

  it('Dİ-6.1.9: Türkçe karakterler şifrele–çöz sonrası değişmez', async () => {
    const key = await generateVaultKey();
    const asset: AssetPlain = { type: 'NOT', title: 'ŞĞÜİÖÇ ışğüöç', fields: { not: 'ŞĞÜİÖÇ ışğüöç' } };
    expect(await decryptAsset(await encryptAsset(asset, key), key)).toEqual(asset);
    expect(await openText(await sealText('Çiğdem Işık', key), key)).toBe('Çiğdem Işık');
  });

  it('FR-4.2.3: 1.000 şifrelemede yinelenen IV yok ve IV 96 bit', async () => {
    const key = await generateVaultKey();
    const ivs = new Set<string>();
    for (let i = 0; i < 1000; i++) {
      const { iv } = await encryptAsset({ type: 'NOT', title: 't', fields: { n: String(i) } }, key);
      expect(fromB64(iv).length).toBe(12);
      ivs.add(iv);
    }
    expect(ivs.size).toBe(1000);
  });

  it('FR-4.2.4: 1 MB kabul, 1 MB + 1 bayt ret', async () => {
    const key = await generateVaultKey();
    const mb = 1024 * 1024;
    const file = (n: number): AssetPlain => ({
      type: 'BELGE',
      title: '',
      fields: {},
      file: { name: '', mime: 'application/octet-stream', dataB64: toB64(new Uint8Array(n)) },
    });
    expect(assetPayloadSize(file(mb))).toBe(mb);
    await expect(encryptAsset(file(mb), key)).resolves.toBeTruthy();
    await expect(encryptAsset(file(mb + 1), key)).rejects.toMatchObject({ code: 'BOYUT_ASIMI' });
  });

  it('FR-4.9.7: baytı değişmiş varlık çözülmez', async () => {
    const key = await generateVaultKey();
    const enc = await encryptAsset(sample, key);
    const bytes = fromB64(enc.blob);
    bytes[5] ^= 0x01;
    await expect(decryptAsset({ iv: enc.iv, blob: toB64(bytes) }, key)).rejects.toBeInstanceOf(CryptoError);
  });

  it('FR-4.2.1 / FR-4.6.4: anahtar KEK ile sarmalanır; sarmalanmış metin düz anahtarı içermez', async () => {
    const key = await generateVaultKey();
    const { kek } = await deriveForAccount('a@b.com', 'dogru-ana-parola-12');
    const wrapped = await wrapKey(key, kek);
    const hex = await exportKeyHex(key);
    expect(Array.from(fromB64(wrapped), (b) => b.toString(16).padStart(2, '0')).join('')).not.toContain(hex);
    const back = await unwrapKey(wrapped, kek);
    expect(await exportKeyHex(back)).toBe(hex);
  });

  it('yanlış parolanın KEK’i ile anahtar açılmaz', async () => {
    const key = await generateVaultKey();
    const right = await deriveForAccount('a@b.com', 'dogru-ana-parola-12');
    const wrong = await deriveForAccount('a@b.com', 'yanlis-ana-parola-12');
    const wrapped = await wrapKey(key, right.kek);
    await expect(unwrapKey(wrapped, wrong.kek)).rejects.toMatchObject({ code: 'COZME_BASARISIZ' });
  });
});

describe('anahtar türetme (FR-4.1.3)', () => {
  it('aynı e-posta ve parola aynı doğrulayıcıyı verir; e-posta büyük/küçük harf duyarsız', async () => {
    const a = await deriveForAccount('Ayse@Ornek.com', 'dogru-ana-parola-12');
    const b = await deriveForAccount('ayse@ornek.com', 'dogru-ana-parola-12');
    expect(a.authVerifier).toBe(b.authVerifier);
    expect(fromB64(a.authVerifier).length).toBe(32);
  });

  it('doğrulayıcı parolayı içermez ve parola değişince değişir', async () => {
    const a = await deriveForAccount('ayse@ornek.com', 'dogru-ana-parola-12');
    const b = await deriveForAccount('ayse@ornek.com', 'dogru-ana-parola-13');
    expect(a.authVerifier).not.toBe(b.authVerifier);
    expect(a.authVerifier).not.toContain('dogru');
  });

  it('KEK dışa aktarılamaz', async () => {
    const { kek } = await deriveForAccount('ayse@ornek.com', 'dogru-ana-parola-12');
    expect(kek.extractable).toBe(false);
  });
});
