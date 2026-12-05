-- 004: Veritabanı rolleri ve en az yetki (Dİ-6.1.5, FR-4.5.11)
-- Üretimde API "dm_app", zamanlayıcı "dm_scheduler" rolündeki kullanıcılarla bağlanır
-- (bkz. veri_tabanı_mimarisi/README.md). Roller parolasızdır (NOLOGIN); giriş kullanıcıları
-- kurulumda bu rollere üye yapılır.

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'dm_app') THEN
    CREATE ROLE dm_app NOLOGIN;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'dm_scheduler') THEN
    CREATE ROLE dm_scheduler NOLOGIN;
  END IF;
END
$$;

-- Uygulama rolü: denetim günlüğü hariç tüm iş tablolarında okuma/yazma
GRANT USAGE ON SCHEMA public TO dm_app, dm_scheduler;
GRANT SELECT, INSERT, UPDATE, DELETE ON
  users, consents, email_verifications, sessions, otp_codes, login_attempts,
  vaults, assets, heirs, grants, trustees, shares, claims, share_submissions,
  liveness_processes, reminders, email_outbox
TO dm_app;
-- Dİ-6.1.5: denetim tablosunda yalnız INSERT ve SELECT
GRANT SELECT, INSERT ON audit_log TO dm_app;
GRANT USAGE ON ALL SEQUENCES IN SCHEMA public TO dm_app, dm_scheduler;

-- FR-4.5.11 / BR-06: zamanlayıcı şifreli varlık ve parça sunumu tablolarına erişemez.
-- Yalnız durum değiştirmek ve bildirim istemek için gereken sütunlar açılır.
GRANT SELECT (id, email, interval_days, last_proof_at) ON users TO dm_scheduler;
GRANT SELECT (id, owner_id, state, key_version, k, n) ON vaults TO dm_scheduler;
GRANT UPDATE (state, updated_at) ON vaults TO dm_scheduler;
GRANT SELECT (id, vault_id, email) ON heirs TO dm_scheduler;
GRANT SELECT (heir_id, vault_id, state) ON grants TO dm_scheduler;
GRANT SELECT, INSERT, UPDATE ON liveness_processes, reminders TO dm_scheduler;
GRANT SELECT, INSERT, UPDATE ON email_outbox TO dm_scheduler;
GRANT SELECT, INSERT ON audit_log TO dm_scheduler;
-- assets, share_submissions, shares, trustees, claims: yetki YOK
