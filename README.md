# Dijital Miras: Sıfır Bilgi Dijital Miras Kasası

> Dijital Miras bir vasiyetname yerine geçmez, resmi ölüm tespiti yapmaz ve mirasçılık belgesi düzenlemez.

Yerel bilgisayarda (localhost) çalıştırma. Gerekenler: **Node.js 20 LTS (≥ 20.11)** ve **PostgreSQL**.

| Klasör | İçerik |
|---|---|
| `frontend` | React web arayüzü (şifreleme tarayıcıda yapılır) |
| `backend` | REST API (Express), ayarlar `backend/.env` |
| `arka_plan_servisleri` | Yaşam kanıtı zamanlayıcısı ve e-posta kuyruğu (API ile aynı süreçte çalışır) |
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

Kasa iki yoldan TALEBE AÇIK olur. Açılmadan erişim talebi oluşturulamaz.

- **Doğal yol:** Sahip aralık süresince yaşam kanıtı vermezse 30 günlük onay süreci başlar; 0, 7, 14, 21 ve 28. günlerde hatırlatma gider. 30. günün sonunda kasa açılır.
- **Belge yolu:** Yetkili mirasçı portalda ölüm belgesini (barkod, ölüm tarihi, PDF) sunar. Yönetici barkodu e-Devlet belge doğrulama sayfasında elle denetler ve kimliği karşılaştırır. Onaylarsa kasa beklemeden açılır; reddederse neden mirasçıya gider.

Kasa açılınca mirasçılara güvenilir kişilerin iletişim bilgileri, güvenilir kişilere parça girme çağrısı gider. Mirasçı talep oluşturur; güvenilir kişiler kodlarını bir kez girer; K parça tamamlanınca içerik mirasçının tarayıcısında çözülür. Sahip her aşamada "Hayattayım" diyerek süreci, başvuruyu ve talepleri durdurabilir.

Belgeler `DOC_ENC_KEY` ile şifreli saklanır ve karardan 30 gün sonra silinir; yalnız SHA-256 özeti kalır.

## Testler

```
npm run typecheck
$env:TEST_DATABASE_URL = "postgres://postgres:PAROLAN@localhost:5432/postgres"
npm test
```

Testler gerçek PostgreSQL ister ve verilen sunucuda `dm_test_…` adlı geçici veritabanları açıp siler; kendi veritabanlarına dokunmaz. Bağlanan kullanıcı veritabanı ve rol oluşturabilmelidir.

## Sunumda zamanı ileri sarma (PowerShell)

```
Invoke-RestMethod -Method Post -Uri http://localhost:3000/api/dev/clock -ContentType "application/json" -Body '{"advanceMinutes":131040}'
Invoke-RestMethod -Method Post -Uri http://localhost:3000/api/dev/run-jobs -ContentType "application/json" -Body '{}'
```
131040 dakika = 91 gün. Saat ileri alınınca oturumlar kapanır; yeniden giriş yapılır. 30 günlük süreci bitirmek için ayrıca `43200` dakika (30 gün) ileri al ve işleri yeniden çalıştır. Saat yalnız API sürecinin belleğindedir; API yeniden başlayınca gerçek zamana döner.
