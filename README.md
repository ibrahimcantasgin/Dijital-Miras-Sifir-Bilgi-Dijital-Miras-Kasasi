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

1. `backend/.env` içindeki `DATABASE_URL` satırına PostgreSQL parolanı yaz. Veritabanı yoksa ilk açılışta oluşturulur.
2. Kök klasörde bir kez: `npm install`
3. Terminal 1: `npm run dev:api` (“API dinliyor” yazısını bekle)
4. Terminal 2: `npm run dev:web`, ardından http://localhost:5173
5. Yönetici hesabı için bir kez: `npm run seed:admin` (bilgiler `backend/.env` içinde)

Gönderilen e-postalar (doğrulama bağlantısı, giriş kodları): http://localhost:5173/api/dev/mails

Sunucusuz gösterim (yalnız arayüz, örnek verilerle): `npm run dev:demo`

## Sunumda zamanı ileri sarma (PowerShell)

```
Invoke-RestMethod -Method Post -Uri http://localhost:3000/api/dev/clock -ContentType "application/json" -Body '{"advanceMinutes":131040}'
Invoke-RestMethod -Method Post -Uri http://localhost:3000/api/dev/run-jobs -ContentType "application/json" -Body '{}'
```
131040 dakika = 91 gün. Saat ileri alınınca oturumlar kapanır; yeniden giriş yapılır.
