# Dijital Miras: Sıfır Bilgi Dijital Miras Kasası

> Dijital Miras bir vasiyetname yerine geçmez, resmi ölüm tespiti yapmaz ve mirasçılık belgesi düzenlemez.

Yerel bilgisayarda (localhost) çalıştırma. Gerekenler: **Node.js 20 LTS (≥ 20.11)** ve **PostgreSQL**.

| Klasör | İçerik |
|---|---|
| `frontend` | React web arayüzü (şifreleme tarayıcıda yapılır) |
| `backend` | REST API (Express), ayarlar `backend/.env` |
| `arka_plan_servisleri` | Yaşam sayacı ve e-posta kuyruğu (API ile aynı süreçte çalışır) |
| `kriptografi` | Argon2id, AES-256-GCM, Shamir, RSA-OAEP |
| `güvenlik_mimarisi` | Ortak tipler, durumlar, hata kodları ve `openapi.yaml` |
| `veri_tabanı_mimarisi` | PostgreSQL tabloları (API açılırken otomatik kurulur) |

## Çalıştırma

1. `backend/.env.example` dosyasını `backend/.env` olarak kopyala, `DATABASE_URL` satırına PostgreSQL parolanı ve `ADMIN_PASSWORD` satırına bir yönetici parolası (en az 12 karakter) yaz. Veritabanı yoksa ilk açılışta oluşturulur.
2. Kök klasörde bir kez: `npm install`
3. Terminal 1: `npm run dev:api` (“API dinliyor” yazısını bekle)
4. Terminal 2: `npm run dev:web`, ardından http://localhost:5173
5. Yönetici hesabı için bir kez: `npm run seed:admin` (bilgiler `backend/.env` içinde)

Gönderilen e-postalar (doğrulama bağlantısı, giriş kodları): http://localhost:5173/api/dev/mails

Sunucusuz gösterim (yalnız arayüz, örnek verilerle): `npm run dev:demo`

## Örnek veri

`npm run seed:demo`, boş veya örnek hesapların bulunmadığı bir veritabanında iki sahip (Mehmet, Selin), bir yönetici, mirasçılar ve güvenilir kişiler oluşturur; iki kasa da HAZIR olur. Ayşe, Mehmet'in mirasçısı ve Selin'in güvenilir kişisidir. Rastgele üretilen parolalar, parça kartları ve üzerinde "ÖRNEKTİR, GEÇERSİZDİR" yazan deneme PDF'i yalnız `gelistirme/` klasörüne yazılır (depoya girmez).

## Kasa nasıl açılır?

| | 1. yol: ölüm belgesi | 2. yol: yaşam sayacı |
|---|---|---|
| Başlatan | Yetkili mirasçı portaldan belge sunar | Sahip 365 gün hiç giriş yapmaz |
| Sayaç | Belge sunulunca durur; ret edilirse kaldığı günden sürer | 28, 21, 14, 7, 5, 4, 3, 2, 1 gün kala sahibe uyarı gider |
| Karar | Yönetici belgeyi inceler, gerekirse sahibe veya başvurana ulaşır | Süre dolunca mirasçılar ve güvenilir kişiler uyarılır |
| Açılan | Sahibin yetkili mirasçısı olan **bütün** kasaları (TASLAK dahil) | Sahibin HAZIR kasaları |
| Mirasçı ne yapar | E-posta koduyla girer, “Kasayı aç”a basar; başka kod veya kart istenmez | Talep oluşturur, güvenilir kişilerden K parçayı (`DM1-…`) bekler |
| Güvenilir kişiler | Devre dışı | Gerekli |

- **Sahibin her girişi** (sayfa yenilenince kilidi ana parolayla açmak da giriştir) sayacı 365 güne çıkarır; varsa belge başvurusunu, açılışı ve talepleri iptal eder.
- **Belge yolu nasıl doğrudan açılır?** Sahibin tarayıcısı kasa anahtarının bir kopyasını sistemin açılış anahtarıyla şifreleyip sunucuya bırakır. Sunucu kopyayı yalnız belge onaylandıktan sonra çözer ve yetkili mirasçıya verir. Açılış anahtarı ilk çalıştırmada üretilir ve `DOC_ENC_KEY` ile korunur.
- **Güvenlik sınırı:** Bu nedenle belge yolu sıfır bilgi değildir. Yalnız veritabanını ele geçiren biri kasayı açamaz; ama veritabanını ve `DOC_ENC_KEY`'i birlikte elinde tutan (sunucuyu işleten) biri teknik olarak açabilir. Yayında `DOC_ENC_KEY` gizli tutulmalı ve yedeklenmelidir.
- **`DOC_ENC_KEY` sonradan değiştirilmez:** değişirse saklanan kopyalar çözülemez; sunucu açılışta hata verip durur.
- **Eski kasalar:** Bu sürümden önceki kasalarda kopya yoktur. Sahip bir kez giriş yapınca tarayıcısı kendiliğinden ekler. Sahip hiç girmeden belge onaylanırsa o kasa yalnız güvenilir kişilerin parçalarıyla açılır.
- Sunucu uzun süre kapalı kaldıysa ve hiç uyarı gidemediyse önce son uyarı gider, kasa en erken 24 saat sonra açılır.

## Geçici ayar: her tür belge

Deneme ve tanıtım için ölüm belgesi olarak PDF dışındaki dosyalar da (fotoğraf, Word vb., en çok 5 MB) kabul edilir. Kapatmak için `güvenlik_mimarisi/src/constants.ts` içindeki `ACCEPT_ANY_CERT_FILE` değerini `false` yap. `NODE_ENV=production` iken sunucu her zaman yalnız PDF kabul eder. Kasa yine yönetici onayı olmadan açılmaz.

## KVKK aydınlatma metni

Metin `güvenlik_mimarisi/src/privacyNotice.ts` dosyasındadır ve `/aydinlatma` sayfasında yayımlanır (yazdırılabilir). Kasa sahibi, mirasçı ve güvenilir kişi “Okudum, anladım” kutusunu işaretlemeden sisteme giremez; engel sunucuda da uygulanır (403 `AYDINLATMA_GEREKLI`). Kurul'un 2026/347 sayılı ilke kararı gereği bu kutu açık rıza değildir. Metin değişince `PRIVACY_NOTICE_VERSION` artırılır ve herkese yeniden sorulur. Metindeki iletişim adresi `PRIVACY_CONTACT_EMAIL`, boşsa `MAIL_FROM` adresidir. Metin yayına çıkmadan bir hukukçuya okutulmalıdır.

Belgeler `DOC_ENC_KEY` ile şifreli saklanır ve karardan 30 gün sonra başvuranın adı ve telefonuyla birlikte silinir; barkod, ölüm tarihi, SHA-256 özeti ve karar kalır.

## Testler

```
npm run typecheck
$env:TEST_DATABASE_URL = "postgres://postgres:PAROLAN@localhost:5432/postgres"
npm test
```

Testler gerçek PostgreSQL ister ve verilen sunucuda `dm_test_…` adlı geçici veritabanları açıp siler; kendi veritabanlarına dokunmaz. Bağlanan kullanıcı veritabanı ve rol oluşturabilmelidir.

## Sunumda zamanı ileri sarma (PowerShell)

```
Invoke-RestMethod -Method Post -Uri http://localhost:3000/api/dev/clock -ContentType "application/json" -Body '{"advanceMinutes":485280}'
Invoke-RestMethod -Method Post -Uri http://localhost:3000/api/dev/run-jobs -ContentType "application/json" -Body '{}'
```
1. `485280` dakika = 337 gün: “28 gün kaldı” uyarısı gider.
2. `38880` dakika = 27 gün: “1 gün kaldı” uyarısı gider.
3. `1440` dakika = 1 gün: süre dolar, kasa açılır; mirasçılara ve güvenilir kişilere e-posta gider.

Her adımda iki komutu da çalıştır. **Arada sahip hesabıyla giriş yapma**: her giriş sayacı 365 güne döndürür. Saat ileri alınınca oturumlar kapanır. Saat yalnız API sürecinin belleğindedir; API yeniden başlayınca gerçek zamana döner.
