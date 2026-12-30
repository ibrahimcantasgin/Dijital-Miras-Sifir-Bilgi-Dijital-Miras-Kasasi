-- 006: İki açılış yolu, 365 günlük sayaç, mirasçı kartı ve herkes için aydınlatma kaydı
--  1. yol: ölüm belgesi onayı → sahibin bütün kasaları açılır, mirasçı kendi kartıyla girer
--  2. yol: 365 günlük sayaç dolar → güvenilir kişiler K parçayı toplar

-- ---------- Sayaç ----------
-- Süre herkes için 365 gündür ve koddadır (LIVENESS_DAYS); kişiye göre aralık kalktı
ALTER TABLE users DROP COLUMN interval_days;
ALTER TABLE users
  -- Ölüm belgesi incelenirken sayaç bu anda durur; ret veya iptalde last_proof_at durma süresi kadar ileri alınır
  ADD COLUMN counter_paused_at timestamptz,
  -- Her yaşam kanıtında artar; uyarıların dönem başına bir kez gitmesini sağlar
  ADD COLUMN proof_cycle       integer NOT NULL DEFAULT 0,
  ADD COLUMN phone             text CHECK (phone IS NULL OR length(phone) BETWEEN 7 AND 21);

-- Uyarılar artık kasa başına değil sahip başınadır (birden çok kasası olana tek e-posta)
DROP TABLE reminders;
CREATE TABLE liveness_reminders (
  user_id      uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  proof_cycle  integer NOT NULL,
  days_left    integer NOT NULL CHECK (days_left IN (28, 21, 14, 7, 5, 4, 3, 2, 1)),
  created_at   timestamptz NOT NULL,
  PRIMARY KEY (user_id, proof_cycle, days_left)
);

-- ---------- 30 günlük onay süreci kalktı ----------
-- Yarım kalan onay süreçleri kapatılır; bu kasalarda sayaç son yaşam kanıtından itibaren 365 güne göre sürer
DELETE FROM liveness_processes WHERE state = 'SURUYOR';
UPDATE vaults SET state = 'HAZIR' WHERE state = 'ONAY_SURECINDE';
ALTER TABLE vaults DROP CONSTRAINT vaults_state_check;
ALTER TABLE vaults ADD CONSTRAINT vaults_state_check CHECK (state IN ('TASLAK', 'HAZIR', 'TALEBE_ACIK'));

-- Süreç satırı artık yalnız "kasa açıldı" kaydıdır
ALTER TABLE liveness_processes DROP CONSTRAINT liveness_processes_check;
ALTER TABLE liveness_processes DROP COLUMN ends_at;
ALTER TABLE liveness_processes RENAME COLUMN started_at TO opened_at;
ALTER TABLE liveness_processes ALTER COLUMN state DROP DEFAULT;
ALTER TABLE liveness_processes DROP CONSTRAINT liveness_processes_state_check;
ALTER TABLE liveness_processes ADD CONSTRAINT liveness_processes_state_check
  CHECK (state IN ('SURE_DOLDU', 'BELGEYLE_ACILDI', 'SAHIP_IPTAL'));
-- Kartla ilk görüntüleme: sahibe bir kez haber verilir
ALTER TABLE liveness_processes ADD COLUMN first_viewed_at timestamptz;
DROP INDEX liveness_one_open_uq;
CREATE UNIQUE INDEX liveness_one_open_uq ON liveness_processes (vault_id) WHERE state IN ('SURE_DOLDU', 'BELGEYLE_ACILDI');

-- ---------- Mirasçı kartı ----------
ALTER TABLE heirs
  ADD COLUMN card_vault_key    bytea,        -- kasa anahtarı, kart sırrıyla şifreli; belge onaylanınca mirasçıya verilir
  ADD COLUMN card_secret_enc   bytea,        -- kart sırrı, kasa anahtarıyla şifreli; sunucu çözemez
  ADD COLUMN card_delivered_at timestamptz,
  ADD CONSTRAINT heirs_card_chk CHECK (
    (card_vault_key IS NULL) = (card_secret_enc IS NULL) AND (card_delivered_at IS NULL OR card_vault_key IS NOT NULL)
  );

-- ---------- Ölüm belgesi başvurusu: kasa değil kişi hakkındadır ----------
ALTER TABLE death_certificates
  ADD COLUMN owner_id        uuid REFERENCES users (id) ON DELETE CASCADE,
  -- Yönetici gerekirse başvurana ulaşır; belge içeriğiyle birlikte silinir
  ADD COLUMN applicant_name  text CHECK (applicant_name IS NULL OR length(applicant_name) BETWEEN 2 AND 100),
  ADD COLUMN applicant_phone text CHECK (applicant_phone IS NULL OR length(applicant_phone) BETWEEN 7 AND 21);
UPDATE death_certificates d SET owner_id = v.owner_id FROM vaults v WHERE v.id = d.vault_id;
ALTER TABLE death_certificates ALTER COLUMN owner_id SET NOT NULL;
-- Eskiden her kasa için ayrı başvuru vardı; aynı kişi için birden çok bekleyen varsa ilki kalır
UPDATE death_certificates SET state = 'IPTAL', purge_at = COALESCE(purge_at, now() + interval '30 days')
WHERE state = 'INCELEMEDE' AND id NOT IN (
  SELECT DISTINCT ON (owner_id) id FROM death_certificates WHERE state = 'INCELEMEDE' ORDER BY owner_id, created_at, id
);
DROP INDEX death_certificates_one_pending_uq;
CREATE UNIQUE INDEX death_certificates_one_pending_uq ON death_certificates (owner_id) WHERE state = 'INCELEMEDE';
CREATE INDEX death_certificates_owner_idx ON death_certificates (owner_id, created_at DESC);
UPDATE users u SET counter_paused_at = GREATEST(d.at, u.last_proof_at)
FROM (SELECT owner_id, min(created_at) AS at FROM death_certificates WHERE state IN ('INCELEMEDE', 'ONAYLANDI') GROUP BY owner_id) d
WHERE d.owner_id = u.id;

-- ---------- Aydınlatma metni: mirasçı ve güvenilir kişi ----------
-- Sahiplerin kaydı "consents" tablosunda kalır. Tablo adı eskidir: kayıt açık rızayı değil, metnin okunduğunu gösterir.
COMMENT ON TABLE consents IS 'Kasa sahibinin okudum-anladım kaydı (aydınlatma metni sürümü ve zamanı). Açık rıza kaydı değildir.';
CREATE TABLE portal_notice_reads (
  email    text NOT NULL CHECK (email = lower(email)),
  version  integer NOT NULL CHECK (version >= 1),
  read_at  timestamptz NOT NULL,
  PRIMARY KEY (email, version)
);

-- ---------- Yetkiler ----------
GRANT SELECT, INSERT, UPDATE, DELETE ON liveness_reminders TO dm_app;
GRANT SELECT, INSERT, DELETE ON portal_notice_reads TO dm_app;
GRANT SELECT, INSERT ON liveness_reminders TO dm_scheduler;
GRANT SELECT (counter_paused_at, proof_cycle) ON users TO dm_scheduler;
-- Süresi dolan belgeyle birlikte başvuranın adı ve telefonu da silinir; zamanlayıcı bunları okuyamaz
GRANT UPDATE (applicant_name, applicant_phone) ON death_certificates TO dm_scheduler;
-- Zamanlayıcı mirasçı kartının şifreli değerlerini, telefonları ve portal kayıtlarını okuyamaz (yetki yok)
