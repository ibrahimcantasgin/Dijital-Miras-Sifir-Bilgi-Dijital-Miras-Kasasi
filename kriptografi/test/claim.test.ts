import { describe, expect, it, beforeAll } from 'vitest';
import {
  checkSupport,
  decryptShare,
  encryptShareForClaim,
  generateClaimKeyPair,
  probeSupport,
  setKdfParams,
  splitKey,
  generateVaultKey,
  unwrapPrivateKey,
  wrapPrivateKey,
  fromB64,
  fromUtf8,
} from '../src/index.js';

beforeAll(() => setKdfParams({ iterations: 1, memorySize: 1024, parallelism: 1 }));

describe('talep anahtar çifti (RSA-OAEP 3072)', () => {
  it('FR-4.7.5/4.7.6/4.8.3/4.9.3: parça açık anahtarla şifrelenir, talep parolasıyla açılan özel anahtarla çözülür', async () => {
    const pair = await generateClaimKeyPair();
    const wrapped = await wrapPrivateKey(pair.privateKey, 'talep-parolasi-1');
    const [share] = await splitKey(await generateVaultKey(), 2, 3);

    const enc = await encryptShareForClaim(share.value, pair.publicKeyB64);
    expect(fromB64(enc).length).toBe(384); // 3072 bit
    expect(atob(enc)).not.toContain(share.value);

    const priv = await unwrapPrivateKey(wrapped, 'talep-parolasi-1');
    expect(await decryptShare(enc, priv)).toBe(share.value);
  }, 30_000);

  it('UC-10 A2: hatalı talep parolası özel anahtarı açmaz', async () => {
    const pair = await generateClaimKeyPair();
    const wrapped = await wrapPrivateKey(pair.privateKey, 'talep-parolasi-1');
    await expect(unwrapPrivateKey(wrapped, 'yanlis-parola')).rejects.toMatchObject({ code: 'PAROLA_HATALI' });
  }, 30_000);

  it('sarmalanmış özel anahtar düz PKCS#8 içermez', async () => {
    const pair = await generateClaimKeyPair();
    const pkcs8 = new Uint8Array(await crypto.subtle.exportKey('pkcs8', pair.privateKey));
    const wrapped = fromB64(await wrapPrivateKey(pair.privateKey, 'talep-parolasi-1'));
    const needle = Array.from(pkcs8.subarray(40, 72)).join(',');
    expect(Array.from(wrapped).join(',')).not.toContain(needle);
  }, 30_000);

  it('başka talebin anahtarıyla şifrelenmiş parça çözülemez', async () => {
    const a = await generateClaimKeyPair();
    const b = await generateClaimKeyPair();
    const enc = await encryptShareForClaim('801abc', a.publicKeyB64);
    await expect(decryptShare(enc, b.privateKey)).rejects.toMatchObject({ code: 'COZME_BASARISIZ' });
    expect(fromUtf8(new TextEncoder().encode('x'))).toBe('x');
  }, 30_000);
});

describe('tarayıcı desteği (FR-4.2.6)', () => {
  it('Node 20 Web Crypto desteklenir', async () => {
    expect(checkSupport()).toBe(true);
    expect(await probeSupport()).toBe(true);
  }, 30_000);

  it('crypto.subtle yoksa destek yok', () => {
    const original = Object.getOwnPropertyDescriptor(globalThis, 'crypto')!;
    Object.defineProperty(globalThis, 'crypto', { value: { getRandomValues: () => null }, configurable: true });
    try {
      expect(checkSupport()).toBe(false);
    } finally {
      Object.defineProperty(globalThis, 'crypto', original);
    }
  });
});
