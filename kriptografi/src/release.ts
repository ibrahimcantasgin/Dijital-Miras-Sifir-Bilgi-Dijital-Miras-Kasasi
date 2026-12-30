/**
 * Belge yolu: sahibin tarayıcısı kasa anahtarının bir kopyasını sistemin açılış anahtarıyla şifreler. Sunucu bu kopyayı
 * ölüm belgesi onaylanınca çözer ve yetkili mirasçıya verir; mirasçıdan ayrıca kod veya kart istenmez.
 *
 * Bu yol sıfır bilgi değildir: açılış anahtarı sunucudadır. Kopya onaydan önce kullanılmaz, ama sunucuyu ve
 * DOC_ENC_KEY'i birlikte elinde tutan biri teknik olarak kasayı açabilir.
 */
import { encryptShareForClaim } from './claim.js';
import { exportKeyHex, importKeyHex } from './vault.js';

/** Kasa anahtarını açılış anahtarının açık yarısıyla (SPKI, Base64) şifreler */
export async function sealForRelease(vaultKey: CryptoKey, publicKeyB64: string): Promise<string> {
  return encryptShareForClaim(await exportKeyHex(vaultKey), publicKeyB64);
}

/** Mirasçı: onaydan sonra sunucunun verdiği kasa anahtarı (onaltılık) */
export const importReleasedKey = (hex: string): Promise<CryptoKey> => importKeyHex(hex);
