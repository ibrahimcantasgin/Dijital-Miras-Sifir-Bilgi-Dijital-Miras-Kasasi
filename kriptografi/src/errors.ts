/** Kripto modülü hataları. Mesajlarda içerik, parça veya parola bulunmaz. */
export type CryptoErrorCode =
  | 'DESTEK_YOK'
  | 'BOYUT_ASIMI'
  | 'ESIK_GECERSIZ'
  | 'COZME_BASARISIZ'
  | 'PAROLA_HATALI'
  | 'KART_BICIMI'
  | 'PARCA_YETERSIZ';

export class CryptoError extends Error {
  constructor(
    public readonly code: CryptoErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'CryptoError';
  }
}
