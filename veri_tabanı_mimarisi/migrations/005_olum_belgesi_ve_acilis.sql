-- 005: Ölüm belgesi başvurusu, belgeyle açılış, sahip kimliği ve güvenilir kişi iletişim bilgisi

-- Sahibin adı ve doğum tarihi belgeyle karşılaştırılır. Yeni kayıtta API zorunlu tutar; eski satırlarda NULL olabilir.
ALTER TABLE users
  ADD COLUMN full_name  text CHECK (full_name IS NULL OR length(full_name) BETWEEN 2 AND 100),
  ADD COLUMN birth_date date;

-- name_enc kasa anahtarıyla şifrelidir ve sunucuca okunamaz. Kasa açılınca mirasçıya kimin aranacağını
-- bildirebilmek için ad ve telefon ayrıca düz tutulur. Eski kayıtta ad yoksa yalnız e-posta kullanılır.
ALTER TABLE trustees
  ADD COLUMN full_name text CHECK (full_name IS NULL OR length(full_name) BETWEEN 2 AND 100),
  ADD COLUMN phone     text CHECK (phone IS NULL OR length(phone) BETWEEN 7 AND 21);

-- Süreç: belgeyle açılış durumu ve açılış yolu
ALTER TABLE liveness_processes
  ADD COLUMN trigger text NOT NULL DEFAULT 'DOGAL_DONGU' CHECK (trigger IN ('DOGAL_DONGU', 'OLUM_BELGESI')),
  -- "Kasa açıldı" iletisi süreç başına bir kez gönderilir
  ADD COLUMN access_notified_at timestamptz;
ALTER TABLE liveness_processes DROP CONSTRAINT liveness_processes_state_check;
ALTER TABLE liveness_processes ADD CONSTRAINT liveness_processes_state_check
  CHECK (state IN ('SURUYOR', 'SURE_DOLDU', 'BELGEYLE_ACILDI', 'SAHIP_IPTAL'));
-- Belge HAZIR kasayı doğrudan açtığında bekleme süresi yoktur: ends_at = started_at
ALTER TABLE liveness_processes DROP CONSTRAINT liveness_processes_check;
ALTER TABLE liveness_processes ADD CONSTRAINT liveness_processes_check
  CHECK (ends_at > started_at OR (trigger = 'OLUM_BELGESI' AND ends_at = started_at));

DROP INDEX liveness_one_open_uq;
CREATE UNIQUE INDEX liveness_one_open_uq ON liveness_processes (vault_id)
  WHERE state IN ('SURUYOR', 'SURE_DOLDU', 'BELGEYLE_ACILDI');

-- Ölüm belgesi başvurusu. Belge kasa içeriği değildir; sunucuda DOC_ENC_KEY ile AES-256-GCM şifreli tutulur.
CREATE TABLE death_certificates (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  vault_id       uuid NOT NULL REFERENCES vaults (id) ON DELETE CASCADE,
  -- Mirasçı silinse de başvurunun kararı kalır
  heir_id        uuid REFERENCES heirs (id) ON DELETE SET NULL,
  process_id     uuid REFERENCES liveness_processes (id) ON DELETE SET NULL,
  barcode        text NOT NULL CHECK (length(barcode) BETWEEN 6 AND 40),
  death_date     date NOT NULL,
  doc_enc        bytea,                 -- iv || şifreli metin || etiket; saklama süresi dolunca NULL
  doc_sha256     text NOT NULL CHECK (doc_sha256 ~ '^[0-9a-f]{64}$'),
  state          text NOT NULL DEFAULT 'INCELEMEDE' CHECK (state IN ('INCELEMEDE', 'ONAYLANDI', 'REDDEDILDI', 'IPTAL')),
  reject_reason  text CHECK (reject_reason IS NULL OR length(reject_reason) BETWEEN 1 AND 500),
  decided_by     uuid REFERENCES users (id) ON DELETE SET NULL,
  decided_at     timestamptz,
  -- Belge içeriğinin silineceği an; silinince NULL yapılır
  purge_at       timestamptz,
  created_at     timestamptz NOT NULL,
  CHECK (state <> 'REDDEDILDI' OR reject_reason IS NOT NULL)
);
-- Kasa başına en çok bir incelemede başvuru
CREATE UNIQUE INDEX death_certificates_one_pending_uq ON death_certificates (vault_id) WHERE state = 'INCELEMEDE';
CREATE INDEX death_certificates_heir_idx ON death_certificates (heir_id);
CREATE INDEX death_certificates_purge_idx ON death_certificates (purge_at) WHERE purge_at IS NOT NULL;

GRANT SELECT, INSERT, UPDATE, DELETE ON death_certificates TO dm_app;

-- Zamanlayıcı: açılış iletisi için güvenilir kişi iletişim bilgisi
GRANT SELECT (id, vault_id, email, full_name, phone) ON trustees TO dm_scheduler;
GRANT SELECT (vault_id, key_version, trustee_id, state) ON shares TO dm_scheduler;
-- Süresi dolan belgeyi siler ve doğal yoldan açılan kasada bekleyen başvuruyu kapatır.
-- doc_enc yalnız yazılabilir (NULL yapmak için); zamanlayıcı belge içeriğini okuyamaz.
GRANT SELECT (id, vault_id, state, purge_at) ON death_certificates TO dm_scheduler;
GRANT UPDATE (state, purge_at, doc_enc) ON death_certificates TO dm_scheduler;
