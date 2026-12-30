-- 007: Mirasçı kartı kaldırıldı. Ölüm belgesi onaylanınca kasa yetkili mirasçıya doğrudan açılır.
-- Bunun için kasa anahtarının bir kopyası, sistemin açılış anahtarıyla şifreli saklanır. Sunucu kopyayı yalnız belge
-- onaylandıktan sonra çözer ve yetkili mirasçıya verir.
ALTER TABLE heirs DROP CONSTRAINT heirs_card_chk;
ALTER TABLE heirs DROP COLUMN card_vault_key, DROP COLUMN card_secret_enc, DROP COLUMN card_delivered_at;

-- Kasa anahtarı, açılış anahtarının açık yarısıyla (RSA-OAEP) şifreli. Bu sürümden önceki kasalarda boştur; sahibin
-- ilk girişinde tarayıcısı doldurur.
ALTER TABLE vaults ADD COLUMN release_key bytea;

-- Sistemin açılış anahtar çifti: tek satır. Özel yarı DOC_ENC_KEY'den türetilen anahtarla şifrelidir; yalnız
-- veritabanını ele geçiren biri kasa açamaz. DOC_ENC_KEY değişirse saklanan kopyalar çözülemez.
CREATE TABLE release_key (
  id               boolean PRIMARY KEY DEFAULT true CHECK (id),
  public_key       bytea NOT NULL,
  private_key_enc  bytea NOT NULL,
  created_at       timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT, INSERT ON release_key TO dm_app;
-- Zamanlayıcı ne açılış anahtarını ne de kasalardaki kopyayı okuyabilir (yetki yok)
