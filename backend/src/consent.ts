/**
 * KB-6 Aydınlatma Metni (6698 sayılı KVKK md. 10). Sürümlü saklanır (Dİ-6.1.6); metin değişirse
 * CONSENT_VERSION artırılır ve sahiplerden sonraki girişte yeniden onay alınır.
 */
import { CONSENT_VERSION } from '@dm/shared';

export const CONSENT_TEXT = `DİJİTAL MİRAS — KİŞİSEL VERİLERİN İŞLENMESİNE İLİŞKİN AYDINLATMA METNİ (Sürüm ${CONSENT_VERSION})

Veri sorumlusu: Dijital Miras proje ekibi (Gazi Üniversitesi Teknoloji Fakültesi, BMT-315 pilot uygulaması).

İşlenen kişisel veriler: Yalnızca e-posta adresiniz ile sistemin çalışması için gereken işletim verileri (hesap durumu, işlem zamanları, oturum kayıtları). Kasalarınıza eklediğiniz varlıklar, kasa adları, mirasçı ve güvenilir kişi adları tarayıcınızda AES-256-GCM ile şifrelenir; sunucu bu içerikleri düz metin olarak hiçbir zaman görmez ve okuyamaz. Ana parolanız sunucuya gönderilmez.

Mirasçı ve güvenilir kişiler: Kasa sahibinin kaydettiği mirasçı ve güvenilir kişilerin yalnızca e-posta adresleri, kendilerine bildirim göndermek amacıyla düz olarak; adları ise şifreli olarak saklanır.

İşleme amaçları: Hesabın oluşturulması ve doğrulanması, oturum güvenliği, yaşam kanıtı hatırlatmaları, mirasçı ve güvenilir kişilere bildirim gönderilmesi, güvenlik ve denetim kayıtlarının tutulması.

Hukuki sebep: KVKK md. 5/1 kapsamında açık rızanız ve md. 5/2-c (sözleşmenin ifası), md. 5/2-f (meşru menfaat).

Aktarım: Kişisel verileriniz yalnızca e-posta iletimi için TLS korumalı SMTP servis sağlayıcısına aktarılır. Yurt dışına aktarım yapılmaz.

Saklama: Veriler hesabınız süresince saklanır; denetim kayıtları kişisel veri içermez.

Haklarınız (KVKK md. 11): Verilerinizin işlenip işlenmediğini öğrenme, düzeltilmesini veya silinmesini isteme ve itiraz etme haklarına sahipsiniz.

Önemli: Dijital Miras bir vasiyetname yerine geçmez, resmi ölüm tespiti yapmaz ve mirasçılık belgesi düzenlemez. Hareketsizlik yalnızca onay sürecini başlatır; kasa içeriğine erişim için mirasçının talebi, erişim yetkisi ve yeterli sayıda güvenilir kişinin parça sunması birlikte gerekir.`;
