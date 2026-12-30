/**
 * Sistemin açılış anahtarı (belge yolu). Sahibin tarayıcısı kasa anahtarını açık yarıyla şifreler; sunucu özel yarıyla
 * yalnız ölüm belgesi onaylanmış kasada çözer. Çift ilk açılışta üretilir; özel yarı veritabanında, DOC_ENC_KEY'den
 * türetilen anahtarla şifreli durur.
 */
import { constants, createCipheriv, createDecipheriv, createPrivateKey, generateKeyPair, hkdfSync, privateDecrypt, randomBytes, type KeyObject } from 'node:crypto';
import { promisify } from 'node:util';
import type { Queryable } from '@dm/shared';

export interface ReleaseKeys {
  /** SPKI, Base64 */
  publicKey(): Promise<string>;
  /** Kasadaki kopyayı çözer: kasa anahtarı, onaltılık */
  open(sealed: Buffer): Promise<string>;
}

/** RSA 3072 şifreli metni her zaman 384 bayttır */
export const RELEASE_KEY_BYTES = 384;

export function createReleaseKeys(db: Queryable, docEncKey: Buffer): ReleaseKeys {
  const kek = Buffer.from(hkdfSync('sha256', docEncKey, Buffer.alloc(0), 'dijital-miras-acilis-anahtari', 32));

  const load = async (): Promise<{ pub: Buffer; priv: KeyObject }> => {
    const read = async () => (await db.query<{ public_key: Buffer; private_key_enc: Buffer }>(`SELECT public_key, private_key_enc FROM release_key`)).rows[0];
    let row = await read();
    if (!row) {
      const pair = await promisify(generateKeyPair)('rsa', {
        modulusLength: 3072,
        publicKeyEncoding: { type: 'spki', format: 'der' },
        privateKeyEncoding: { type: 'pkcs8', format: 'der' },
      });
      const iv = randomBytes(12);
      const c = createCipheriv('aes-256-gcm', kek, iv);
      const enc = Buffer.concat([iv, c.update(pair.privateKey), c.final(), c.getAuthTag()]);
      // Aynı anda açılan iki süreçten yalnız biri yazar; ikisi de yazılanı okur
      await db.query(`INSERT INTO release_key (public_key, private_key_enc) VALUES ($1, $2) ON CONFLICT DO NOTHING`, [pair.publicKey, enc]);
      row = await read();
    }
    const enc = row.private_key_enc;
    try {
      const d = createDecipheriv('aes-256-gcm', kek, enc.subarray(0, 12));
      d.setAuthTag(enc.subarray(enc.length - 16));
      const der = Buffer.concat([d.update(enc.subarray(12, enc.length - 16)), d.final()]);
      return { pub: row.public_key, priv: createPrivateKey({ key: der, format: 'der', type: 'pkcs8' }) };
    } catch {
      throw new Error('Açılış anahtarı çözülemedi: DOC_ENC_KEY bu veritabanında ilk kullanılan değerden farklı. Eski değeri geri yazın.');
    }
  };

  let cached: ReturnType<typeof load> | null = null;
  const keys = () => (cached ??= load().catch((e) => ((cached = null), Promise.reject(e))));
  return {
    publicKey: async () => (await keys()).pub.toString('base64'),
    open: async (sealed) => {
      const hex = privateDecrypt({ key: (await keys()).priv, padding: constants.RSA_PKCS1_OAEP_PADDING, oaepHash: 'sha256' }, sealed).toString('utf8');
      if (!/^[0-9a-f]{64}$/.test(hex)) throw new Error('Açılış kopyası geçersiz');
      return hex;
    },
  };
}
