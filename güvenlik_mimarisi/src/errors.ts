/**
 * Hata kodları. Her hata yanıtı {"kod","mesaj","olayNo"} biçimindedir (Tablo 3.2).
 * Mesajlar Türkçedir, sorunu ve çözümü söyler; teknik ayrıntı, içerik ya da kişisel veri içermez (AK-04, NFR-5.2.11).
 */
export const ErrorCode = {
  DOGRULAMA_HATASI: 'DOGRULAMA_HATASI',
  RIZA_GEREKLI: 'RIZA_GEREKLI',
  OTURUM_GEREKLI: 'OTURUM_GEREKLI',
  GIRIS_HATALI: 'GIRIS_HATALI',
  GIRIS_KILITLI: 'GIRIS_KILITLI',
  EPOSTA_DOGRULANMAMIS: 'EPOSTA_DOGRULANMAMIS',
  YETKI_YOK: 'YETKI_YOK',
  BULUNAMADI: 'BULUNAMADI',
  KASA_KILITLI: 'KASA_KILITLI',
  DURUM_UYGUN_DEGIL: 'DURUM_UYGUN_DEGIL',
  ESIK_GECERSIZ: 'ESIK_GECERSIZ',
  MIRASCI_MEVCUT: 'MIRASCI_MEVCUT',
  MIRAS_SURECI_KAPALI: 'MIRAS_SURECI_KAPALI',
  ACIK_TALEP_VAR: 'ACIK_TALEP_VAR',
  PARCA_DOGRULANAMADI: 'PARCA_DOGRULANAMADI',
  PARCA_ATANMAMIS: 'PARCA_ATANMAMIS',
  PARCA_TEKRAR: 'PARCA_TEKRAR',
  PARCA_ESKI_SURUM: 'PARCA_ESKI_SURUM',
  TALEP_ACIK_DEGIL: 'TALEP_ACIK_DEGIL',
  ERISIM_KOSULLARI: 'ERISIM_KOSULLARI',
  TALEP_IPTAL: 'TALEP_IPTAL',
  OTP_GECERSIZ: 'OTP_GECERSIZ',
  ARALIK_GECERSIZ: 'ARALIK_GECERSIZ',
  SUREC_ACIK: 'SUREC_ACIK',
  BOYUT_ASIMI: 'BOYUT_ASIMI',
  SURUM_UYUSMAZ: 'SURUM_UYUSMAZ',
  TESLIM_BEYANI_GEREKLI: 'TESLIM_BEYANI_GEREKLI',
  BELGE_GECERSIZ: 'BELGE_GECERSIZ',
  BELGE_BOYUT_ASIMI: 'BELGE_BOYUT_ASIMI',
  BASVURU_MEVCUT: 'BASVURU_MEVCUT',
  BELGE_SURECI_KAPALI: 'BELGE_SURECI_KAPALI',
  ONAY_KUTULARI_GEREKLI: 'ONAY_KUTULARI_GEREKLI',
  RET_NEDENI_GEREKLI: 'RET_NEDENI_GEREKLI',
  SUNUCU_HATASI: 'SUNUCU_HATASI',
} as const;
export type ErrorCode = (typeof ErrorCode)[keyof typeof ErrorCode];

export const ERROR_MESSAGES: Record<ErrorCode, string> = {
  DOGRULAMA_HATASI: 'Gönderilen bilgiler eksik ya da hatalı. Alanları kontrol edip tekrar deneyin.',
  RIZA_GEREKLI: 'Devam etmek için aydınlatma metnini onaylayın.',
  OTURUM_GEREKLI: 'Oturumunuz sona erdi. Lütfen yeniden giriş yapın.',
  GIRIS_HATALI: 'E-posta adresi veya ana parola hatalı.',
  GIRIS_KILITLI: 'Çok sayıda başarısız deneme yapıldı. 15 dakika sonra tekrar deneyin.',
  EPOSTA_DOGRULANMAMIS: 'E-posta adresiniz henüz doğrulanmadı. Gelen kutunuzdaki bağlantıyı açın.',
  YETKI_YOK: 'Bu işlem için yetkiniz bulunmuyor.',
  BULUNAMADI: 'İstenen kayıt bulunamadı.',
  KASA_KILITLI: 'Önce yaşam kanıtınızı onaylayın. Onay süreci açıkken bu değişiklik yapılamaz.',
  DURUM_UYGUN_DEGIL: 'Kayıt bu işlem için uygun durumda değil.',
  ESIK_GECERSIZ: 'Eşik değeri 2 ≤ K ≤ N ≤ 10 koşulunu sağlamalıdır.',
  MIRASCI_MEVCUT: 'Bu e-posta adresiyle kayıtlı bir mirasçı bu kasada zaten var.',
  MIRAS_SURECI_KAPALI: 'Bu kasa için miras süreci açık değil.',
  ACIK_TALEP_VAR: 'Bu kasa için açık bir talebiniz zaten var.',
  PARCA_DOGRULANAMADI: 'Parça doğrulanamadı.',
  PARCA_ATANMAMIS: 'Parça doğrulanamadı. Bu parça size atanmamış.',
  PARCA_TEKRAR: 'Bu parça bu talep için zaten sunuldu.',
  PARCA_ESKI_SURUM: 'Bu parça geçersiz kılınmış bir sürüme ait.',
  TALEP_ACIK_DEGIL: 'Bu talep artık açık değil.',
  ERISIM_KOSULLARI: 'Erişim koşulları sağlanmadı.',
  TALEP_IPTAL: 'Talep kasa sahibi tarafından iptal edildi.',
  OTP_GECERSIZ: 'Kod hatalı ya da süresi dolmuş. Yeni kod isteyin.',
  ARALIK_GECERSIZ: 'Yaşam kanıtı aralığı 30, 60, 90 veya 180 gün olmalıdır.',
  SUREC_ACIK: 'Onay süreci açıkken aralık değiştirilemez.',
  BOYUT_ASIMI: 'Varlık 1 MB sınırını aşıyor.',
  SURUM_UYUSMAZ: 'Kasa anahtar sürümü değişmiş. Sayfayı yenileyip tekrar deneyin.',
  TESLIM_BEYANI_GEREKLI: 'Parçayı bu kişiye bizzat teslim ettiğinizi onaylayın.',
  BELGE_GECERSIZ: 'Yalnız PDF belgesi yüklenebilir. Dosyayı kontrol edip tekrar deneyin.',
  BELGE_BOYUT_ASIMI: 'Belge 5 MB sınırını aşıyor.',
  BASVURU_MEVCUT: 'Bu kasa için incelenmekte olan bir ölüm belgesi başvurusu zaten var.',
  BELGE_SURECI_KAPALI: 'Bu kasa için şu anda ölüm belgesi başvurusu yapılamaz.',
  ONAY_KUTULARI_GEREKLI: 'Onaylamak için barkodun doğrulandığını ve kimliğin eşleştiğini işaretleyin.',
  RET_NEDENI_GEREKLI: 'Başvuruyu reddetmek için neden yazın.',
  SUNUCU_HATASI: 'Beklenmeyen bir hata oluştu. Lütfen daha sonra tekrar deneyin.',
};

export interface ErrorBody {
  kod: ErrorCode;
  mesaj: string;
  olayNo: string;
}
