# Kullanıcı belgeleri

> Dijital Miras bir vasiyetname yerine geçmez, resmi ölüm tespiti yapmaz ve mirasçılık belgesi düzenlemez.

Görsel anlatımlı kılavuz (ekran görüntüleri ve diyagramlar): [Dijital_Miras_Kullanim_Kilavuzu.pdf](Dijital_Miras_Kullanim_Kilavuzu.pdf)

KB-6 Aydınlatma Metni uygulamada `/aydinlatma` adresindedir (kaynak: `backend/src/consent.ts`).

## KB-1 Kasa Kurulum Yardımı
1. **Hesap oluşturun.** Ana parolanız en az 12 karakter olmalı. Parola cihazınızdan çıkmaz; unutulursa kasalar **kurtarılamaz**.
2. **Kasa oluşturun** (Kasalarım). Kasa adı tarayıcınızda şifrelenir.
3. **Varlık ekleyin:** çevrim içi hesap, kripto cüzdanı, belge (≤ 1 MB) veya serbest not. Her varlık kaydedilmeden önce şifrelenir.
4. **Mirasçı ekleyin** (Mirasçılar) ve **Yetki ver** ile kasa erişim yetkisi tanıyın. Mirasçı eklemek tek başına erişim vermez.
5. **Güvenilir kişileri ve eşiği belirleyin** (Güvenilir Kişiler). N kişi (en fazla 10) ve K eşiği (2 ≤ K ≤ N) seçin,
   **Parçaları oluştur**'a basın. Her **kartı indirin**, kişiye kendiniz iletin ve **Teslim edildi** işaretleyin.
   Kartlar yalnız o sayfanın belleğindedir; sayfayı kapatırsanız parçaları yeniden oluşturmanız gerekir.
6. En az bir varlık, bir yetkili mirasçı ve tüm kartlar teslim edilince kasa **HAZIR** olur.
7. Parçaları yeniden oluşturmak yeni bir kasa anahtarı üretir, tüm varlıkları yeniden şifreler ve eski kartları geçersiz kılar.

## KB-2 Yaşam Kanıtı Yardımı
- Aralık 30, 60, 90 veya 180 gündür (Güvenlik). Onay süreci açıkken değiştirilemez.
- Son yaşam kanıtı + aralık geçince ilk hatırlatma gönderilir; e-posta sunucusu iletiyi kabul ettiği anda **30 günlük onay süreci**
  başlar ve kasa **ONAY SÜRECİNDE** olur (bu sürede kasa değiştirilemez). 7., 14., 21. ve 28. günlerde hatırlatma gelir.
- **Yaşam Kanıtı** sayfasında ana parolanızla “Hayattayım, onayla” deyin: süreç durur, açık talepler iptal edilir, sunulan parçalar silinir.
- 30 gün içinde onay verilmezse kasa **TALEBE AÇIK** olur ve yetkili mirasçılara e-posta gider. Bu durumda da onay vererek her şeyi durdurabilirsiniz.

## KB-3 Mirasçı Erişim Rehberi
1. Portala (`/portal`) e-posta adresinizle girin; 10 dakika geçerli 6 haneli kod gelir.
2. Kasa **TALEBE AÇIK** ise bir **talep parolası** belirleyip erişim talebi oluşturun. Bu parola içeriği açmanın tek yoludur.
3. Güvenilir kişiler parçalarını sundukça sayı artar. K parçaya ulaşınca talep **ERİŞİME HAZIR** olur ve e-posta alırsınız.
4. Talebi açıp talep parolanızı girin. Parçalar doğrulanır, kasa anahtarı yeniden oluşturulur ve içerik **yalnız tarayıcınızda** çözülür.
   Doğrulanamayan parça olursa dışlanır; yeterli parça kalmazsa talep yeniden parça beklemeye döner.

## KB-4 Parça Sunma Rehberi
- Kartınızı güvenli bir yerde (çevrim dışı) saklayın; kimseyle paylaşmayın. Kart tek başına kasayı açmaz.
- Talep oluşturulunca e-posta alırsınız. Portala kodla girip **Açık talepler** sayfasında `DM1-` ile başlayan kodu yapıştırın veya kart dosyasını seçin.
- Olası mesajlar: “Bu kart başka bir kasaya ait”, “eski bir anahtar sürümüne ait” (sahipten güncel kartı isteyin),
  “Bu parça size atanmamış”, “zaten sunuldu”, “Parça kodunda yazım hatası var” (kodu yeniden kopyalayın).

## KB-5 Yönetici Kılavuzu
- **Kurulum:** `docker compose up --build` (bkz. kök README). Üretimde `NODE_ENV=production`, güçlü `JWT_SECRET`/`OTP_SECRET`,
  `COOKIE_SECURE=1`, `FORCE_HTTPS=1` ve TLS 1.2+ sonlandıran bir ters vekil kullanın. `DM_DEV_TOOLS` kapalı olmalıdır.
- **Veritabanı rolleri:** API `dm_app`, zamanlayıcı `dm_scheduler` üyesi kullanıcılarla bağlanmalıdır (`veri_tabanı_mimarisi/README.md`).
- **SMTP:** Yalnız TLS. Gönderen alan adı için SPF, DKIM ve DMARC kayıtlarını yapılandırın. Geçici (4xx) hatalarda 5, 15 ve 60 dakika
  sonra yeniden denenir; kalıcı hatalar denetim günlüğüne `EPOSTA_HATASI` olarak düşer.
- **Denetim günlüğü:** Yönetici yalnız okur (Denetim Günlüğü sayfası; tarih, olay türü ve kasa numarasıyla süzme, sayfa başına 50 kayıt).
- **Yedek:** `pg_dump -Fc` ile düzenli yedek alın; geri yükleme `pg_restore --clean`.
