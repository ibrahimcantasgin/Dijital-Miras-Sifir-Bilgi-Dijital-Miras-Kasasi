/** Türkçe dil yardımcıları (Dİ-6.1.9: arayüz tek dil, Türkçe). */

/** Sayının okunuşuna göre iyelik eki (3. tekil): bir→i, iki→si, üç→ü, dört→ü, beş→i, altı→sı, yedi→si, sekiz→i, dokuz→u, on→u */
const ONES = ['', '’i', '’si', '’ü', '’ü', '’i', '’sı', '’si', '’i', '’u'];
/** Onluklar: on→u, yirmi→si, otuz→u, kırk→ı, elli→si, altmış→ı, yetmiş→i, seksen→i, doksan→ı */
const TENS = ['', '’u', '’si', '’u', '’ı', '’si', '’ı', '’i', '’i', '’ı'];

/** "N kişiden en az K’sı" gibi ifadeler için: withPossessive(2) → "2’si", withPossessive(10) → "10’u" */
export function withPossessive(n: number): string {
  if (!Number.isInteger(n) || n <= 0 || n >= 100) return String(n);
  const suffix = n % 10 ? ONES[n % 10] : TENS[n / 10];
  return `${n}${suffix}`;
}
