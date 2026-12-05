/**
 * test-vectors.json üretir: bilinen anahtar, bilinen parçalar ve taahhüt özetleri.
 * Metin (API) ve Fehmi (web) bu dosyayı kendi testlerinde kullanır. Biçim v1 ile dondurulur;
 * değişiklik contract/ PR'ı gerektirir.
 */
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  commitShare,
  encodeShareCode,
  encryptAsset,
  importKeyHex,
  sealText,
  splitKey,
  setKdfParams,
  deriveForAccount,
} from '../src/index.js';

const KEY_HEX = '000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f';
const SHORT_ID = 'A1B2C3D4';

async function main() {
  const key = await importKeyHex(KEY_HEX);
  const shares = await splitKey(key, 3, 5);
  const vectors = {
    format: 'dm-test-vectors/v1',
    note: 'Yalnız test içindir. Bu anahtar ve parçalar hiçbir gerçek kasada kullanılmaz.',
    vaultKeyHex: KEY_HEX,
    vaultShortId: SHORT_ID,
    keyVersion: 1,
    k: 3,
    n: 5,
    shares: await Promise.all(
      shares.map(async (s) => ({
        index: s.index,
        value: s.value,
        commitment: await commitShare(s),
        code: encodeShareCode({ vaultShortId: SHORT_ID, version: 1, index: s.index, share: s.value }),
      })),
    ),
    canary: 'KANARYA-7Q2X-ŞĞÜ',
    encryptedCanaryAsset: await encryptAsset(
      { type: 'NOT', title: 'Kanarya', fields: { not: 'KANARYA-7Q2X-ŞĞÜ ŞĞÜİÖÇ ışğüöç' } },
      key,
    ),
    sealedName: await sealText('Ayşe Çığ', key),
    kdf: await (async () => {
      setKdfParams({ iterations: 1, memorySize: 1024, parallelism: 1 });
      const d = await deriveForAccount('Test@Ornek.com', 'dogru-ana-parola-12');
      return {
        params: { iterations: 1, memorySize: 1024, parallelism: 1 },
        email: 'Test@Ornek.com',
        password: 'dogru-ana-parola-12',
        authVerifier: d.authVerifier,
      };
    })(),
  };
  const out = fileURLToPath(new URL('../test-vectors.json', import.meta.url));
  writeFileSync(out, JSON.stringify(vectors, null, 2) + '\n', 'utf8');
  console.log('test-vectors.json yazıldı');
}

main();
