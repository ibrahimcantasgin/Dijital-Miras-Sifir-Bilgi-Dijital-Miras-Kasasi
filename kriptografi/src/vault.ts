/**
 * Kasa anahtarı ve varlık şifreleme (FR-4.2.1–4.2.4, FR-4.4.9, FR-4.6.4, FR-4.9.7).
 * AES-256-GCM; her şifrelemede yeni 96 bit rastgele IV (NIST SP 800-38D).
 */
import { MAX_ASSET_BYTES, type AssetType } from '@dm/shared';
import { b64DecodedLength, concat, fromB64, fromHex, fromUtf8, randomBytes, toB64, toHex, utf8 } from './encoding.js';
import { CryptoError } from './errors.js';

export const IV_BYTES = 12;

/** Tarayıcıda tutulan düz varlık. Sunucuya yalnız şifreli hali gider. */
export interface AssetPlain {
  type: AssetType;
  title: string;
  fields: Record<string, string>;
  file?: { name: string; mime: string; dataB64: string };
}

export interface EncryptedAsset {
  iv: string;
  blob: string;
}

/** FR-4.2.4: varlığın düz içerik boyutu (bayt). Dosya için çözülmüş dosya baytları sayılır. */
export function assetPayloadSize(asset: AssetPlain): number {
  let n = utf8(asset.title).length;
  for (const [k, v] of Object.entries(asset.fields)) n += utf8(k).length + utf8(v).length;
  if (asset.file) n += utf8(asset.file.name).length + b64DecodedLength(asset.file.dataB64);
  return n;
}

/** FR-4.2.1: 256 bit kasa anahtarı. Dışa aktarılabilir; çünkü Shamir ile bölünmesi ve sarmalanması gerekir. */
export async function generateVaultKey(): Promise<CryptoKey> {
  return crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, true, ['encrypt', 'decrypt']);
}

export async function exportKeyRaw(key: CryptoKey): Promise<Uint8Array> {
  return new Uint8Array(await crypto.subtle.exportKey('raw', key));
}

export async function importKeyRaw(raw: Uint8Array): Promise<CryptoKey> {
  if (raw.length !== 32) throw new CryptoError('COZME_BASARISIZ', 'Anahtar uzunluğu geçersiz.');
  return crypto.subtle.importKey('raw', raw, { name: 'AES-GCM' }, true, ['encrypt', 'decrypt']);
}

export async function exportKeyHex(key: CryptoKey): Promise<string> {
  return toHex(await exportKeyRaw(key));
}

export async function importKeyHex(hex: string): Promise<CryptoKey> {
  return importKeyRaw(fromHex(hex));
}

async function gcmEncrypt(key: CryptoKey, plain: Uint8Array): Promise<{ iv: Uint8Array; ct: Uint8Array }> {
  const iv = randomBytes(IV_BYTES);
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, plain));
  return { iv, ct };
}

async function gcmDecrypt(key: CryptoKey, iv: Uint8Array, ct: Uint8Array): Promise<Uint8Array> {
  try {
    return new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, ct));
  } catch {
    throw new CryptoError('COZME_BASARISIZ', 'Şifre çözme veya bütünlük doğrulaması başarısız.');
  }
}

/** Kasa anahtarını KEK ile sarmalar: Base64(iv || AES-GCM(raw key)). */
export async function wrapKey(key: CryptoKey, kek: CryptoKey): Promise<string> {
  const raw = await exportKeyRaw(key);
  const { iv, ct } = await gcmEncrypt(kek, raw);
  raw.fill(0);
  return toB64(concat(iv, ct));
}

export async function unwrapKey(wrapped: string, kek: CryptoKey): Promise<CryptoKey> {
  const bytes = fromB64(wrapped);
  const raw = await gcmDecrypt(kek, bytes.subarray(0, IV_BYTES), bytes.subarray(IV_BYTES));
  const key = await importKeyRaw(raw);
  raw.fill(0);
  return key;
}

/** FR-4.2.2–4.2.3: tür, başlık, alanlar ve dosya birlikte şifrelenir; sunucu türü bile görmez. */
export async function encryptAsset(asset: AssetPlain, key: CryptoKey): Promise<EncryptedAsset> {
  if (assetPayloadSize(asset) > MAX_ASSET_BYTES) {
    throw new CryptoError('BOYUT_ASIMI', 'Varlık 1 MB sınırını aşıyor.');
  }
  const { iv, ct } = await gcmEncrypt(key, utf8(JSON.stringify(asset)));
  return { iv: toB64(iv), blob: toB64(ct) };
}

export async function decryptAsset(enc: EncryptedAsset, key: CryptoKey): Promise<AssetPlain> {
  const plain = await gcmDecrypt(key, fromB64(enc.iv), fromB64(enc.blob));
  return JSON.parse(fromUtf8(plain)) as AssetPlain;
}

/** Kısa metinleri (kasa adı, mirasçı ve güvenilir kişi adı) şifreler: Base64(iv || ct). */
export async function sealText(text: string, key: CryptoKey): Promise<string> {
  const { iv, ct } = await gcmEncrypt(key, utf8(text));
  return toB64(concat(iv, ct));
}

export async function openText(sealed: string, key: CryptoKey): Promise<string> {
  const bytes = fromB64(sealed);
  return fromUtf8(await gcmDecrypt(key, bytes.subarray(0, IV_BYTES), bytes.subarray(IV_BYTES)));
}
