# Dijital-Miras-Sifir-Bilgi-Dijital-Miras-Kasasi
Dijital Miras, bireylerin finansal hesaplar, kripto cüzdanlar, sosyal medya ve bulut depolama gibi dijital varlıklarının; vefat veya iş göremezlik durumunda yasal mirasçılarına güvenli biçimde aktarılmasını sağlayan sıfır bilgi  mimarili yerli bir web platformudur.

> Dijital Miras bir vasiyetname yerine geçmez, resmi ölüm tespiti yapmaz ve mirasçılık belgesi düzenlemez.

## Nasıl çalışır
- **Sıfır bilgi:** Tüm şifreleme tarayıcıda yapılır (Web Crypto, AES-256-GCM). Ana parola sunucuya gitmez; Argon2id ile türetilen
  bir doğrulayıcı ve kasa anahtarlarını sarmalayan bir KEK elde edilir. Sunucu yalnız şifreli blobları ve özetleri görür.
- **K/N eşiği:** Kasa anahtarı Shamir ile N güvenilir kişiye bölünür; parça kartlarını sahip kendisi teslim eder. Sunucuda yalnız
  parçaların SHA-256 taahhüt özetleri vardır.
- **Yaşam kanıtı:** Aralık (30/60/90/180 gün) dolunca ilk hatırlatma gider; SMTP kabul ettiği anda 30 günlük onay süreci başlar
  (7/14/21/28. gün kademeleri). Onay gelmezse kasa **TALEBE AÇIK** olur.
- **Erişim:** Yetkili mirasçı OTP ile girip talep oluşturur (RSA-OAEP 3072 talep anahtarı, talep parolasıyla sarmalanır). Güvenilir
  kişiler parçalarını talep açık anahtarıyla şifreleyip sunar; K parçaya ulaşınca mirasçı içeriği **yalnız kendi tarayıcısında** çözer.
  Sahip herhangi bir anda yaşam kanıtı vererek süreci ve tüm talepleri iptal edebilir.

## Klasörler (npm workspaces)
| Klasör | Paket | İçerik |
|---|---|---|
| `güvenlik_mimarisi/` | `@dm/shared` | OpenAPI sözleşmesi (`openapi.yaml`), tipler, durumlar, hata kodları, olay türleri |
| `kriptografi/` | `@dm/crypto` | Argon2id (hash-wasm), AES-GCM, Shamir (secrets.js-grempe), RSA-OAEP, parça kartı; test vektörleri |
| `veri_tabanı_mimarisi/` | — | PostgreSQL 16.2 migration'ları ve roller ([README](veri_tabanı_mimarisi/README.md)) |
| `arka_plan_servisleri/` | `@dm/background` | node-cron zamanlayıcısı, e-posta kuyruğu ve işçisi (Nodemailer), Türkçe şablonlar |
| `backend/` | `@dm/api` | Express 4.19 REST API, oturum, durum makinesi, denetim günlüğü |
| `frontend/` | `@dm/web` | React 18.2 + Vite 5.4 arayüzü |
| `docs/kullanici/` | — | Kullanıcı belgeleri KB-1…KB-5 ve görsel kullanım kılavuzu (PDF) |

## Gereksinimler
Node.js 20 LTS (≥ 20.11.0). Docker isteğe bağlıdır: geliştirme veritabanı Docker olmadan `embedded-postgres` ile çalışır.

## Hızlı başlangıç (Docker olmadan)
```bash
npm install
npm run dev:db                     # PostgreSQL 16.2'yi .pgdata içinde başlatır ve migration'ları uygular (ayrı terminal)
DM_DEV_TOOLS=1 DM_DEV_MAILBOX=1 npm run dev:api   # API: http://localhost:3000 (ayrı terminal)
npm run dev:web                    # Arayüz: http://localhost:5173
```
`DM_DEV_MAILBOX=1` ile e-postalar SMTP yerine bellekte tutulur ve `GET /api/dev/mails` ile okunur. `DM_DEV_TOOLS=1` ayrıca
`POST /api/dev/clock` (saati ileri sarma) ve `POST /api/dev/run-jobs` (zamanlanmış işleri hemen çalıştırma) uçlarını açar; üretimde kapalıdır.

Yönetici hesabı arayüzden oluşturulmaz:
```bash
ADMIN_EMAIL=yonetici@ornek.com ADMIN_PASSWORD='...' npm run seed:admin -w @dm/api
```

## Docker ile
```bash
cp .env.example .env    # JWT_SECRET ve OTP_SECRET doldurun
docker compose up --build   # http://localhost:3000, e-postalar (Mailpit): http://localhost:8025
```

## Testler
```bash
npm run typecheck
npm test
```
- `kriptografi`: birim testleri ve kapsam eşiği (≥ %80).
- `backend`: gerçek PostgreSQL 16.2 (embedded-postgres) üzerinde uçtan uca senaryolar: kayıt/giriş/kilitleme, kasa hazırlığı,
  yaşam kanıtı süreci ve SMTP yeniden denemeleri, talep–parça sunumu–tarayıcıda çözme, iptal zinciri, anahtar yenileme,
  rol matrisi, denetim günlüğünün değiştirilemezliği, `dm_scheduler` en az yetkisi ve veritabanında düz metin bulunmadığı (kanarya).
- `arka_plan_servisleri`, `güvenlik_mimarisi`, `frontend`: şablon, sözleşme ve form birim testleri.

Not: `embedded-postgres 16.2.0-beta.12` Windows paketindeki bir hata kurulumdan sonra `scripts/patch-embedded-postgres.mjs`
ile düzeltilir (yalnız geliştirme/test veritabanını etkiler).
