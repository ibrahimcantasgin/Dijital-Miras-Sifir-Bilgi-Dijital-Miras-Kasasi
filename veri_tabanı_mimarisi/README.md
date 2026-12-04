# Veri tabanı mimarisi (PostgreSQL 16.2)

Migration dosyaları `migrations/` altındadır ve `backend/src/migrate.ts` tarafından sırayla, her biri tek işlemde uygulanır
(uygulananlar `schema_migrations` tablosunda tutulur). API açılışta migration'ları otomatik uygular (`DM_AUTO_MIGRATE=0` ile kapatılır).

| Dosya | İçerik |
|---|---|
| `001_cekirdek.sql` | Hesap, rıza, e-posta doğrulama, oturum, OTP, giriş denemesi, kasa, varlık, mirasçı, yetki, güvenilir kişi, parça |
| `002_yasam_kaniti.sql` | Yaşam kanıtı süreçleri (kasa başına tek açık süreç), hatırlatma kademeleri, e-posta kuyruğu (outbox) |
| `003_talep_denetim.sql` | Talepler (süreç+mirasçı başına tek açık talep), parça sunumları, salt eklenebilir denetim günlüğü |
| `004_roller.sql` | `dm_app` ve `dm_scheduler` rolleri, en az yetki |

## Sıfır bilgi ilkesi
Sunucu yalnız şifreli bloblar (`bytea`), sarmalanmış anahtarlar, parça **taahhüt özetleri** (SHA-256) ve işletim verisini tutar.
Varlık içeriği, kasa/mirasçı/güvenilir kişi adları ve parça değerleri için düz metin sütunu yoktur. Ana parola hiç gelmez;
yalnız tarayıcıda türetilen doğrulayıcının Argon2id özeti saklanır.

## Bütünlük kuralları
- Durum geçişleri uygulamadaki durum makinesinden (`FOR UPDATE` satır kilidiyle) geçer (Tablo 4.1, Dİ-6.1.4).
- `(kasa, anahtar sürümü, indeks)` ve `(talep, indeks)` benzersizdir: aynı parça iki kez sayılamaz (Dİ-6.1.2).
- `audit_log` tetikleyiciyle UPDATE/DELETE'e kapalıdır (Dİ-6.1.5); kayıtlarda e-posta, içerik veya parça yoktur.

## Roller (FR-4.5.11)
Roller `NOLOGIN` oluşturulur; üretimde giriş kullanıcıları bu rollere üye yapılır:

```sql
CREATE ROLE api_login LOGIN PASSWORD '...' IN ROLE dm_app;
CREATE ROLE zamanlayici_login LOGIN PASSWORD '...' IN ROLE dm_scheduler;
```

API `DATABASE_URL` ile `api_login`, zamanlayıcı `SCHEDULER_DATABASE_URL` ile `zamanlayici_login` kullanıcısıyla bağlanır.
`dm_scheduler` varlık, parça sunumu, parça, güvenilir kişi ve talep tablolarına erişemez; bu, testlerde doğrulanır.

## Yedekleme ve geri yükleme
```bash
pg_dump -Fc -d dijital_miras > yedek.dump
pg_restore -d dijital_miras --clean yedek.dump
```
Yedekler yalnız şifreli içerik barındırır; yine de erişimi kısıtlı bir yerde saklanmalıdır.
