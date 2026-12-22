/**
 * KB-6 Aydınlatma Metni (6698 sayılı KVKK md. 10). Sürümlü saklanır (Dİ-6.1.6); metin değişirse
 * CONSENT_VERSION artırılır ve sahiplerden sonraki girişte yeniden onay alınır.
 */
import { CONSENT_VERSION } from '@dm/shared';

export const CONSENT_TEXT = `DİJİTAL MİRAS — KİŞİSEL VERİLERİN İŞLENMESİNE İLİŞKİN AYDINLATMA METNİ (Sürüm ${CONSENT_VERSION})

Veri sorumlusu: Dijital Miras proje ekibi (Gazi Üniversitesi Teknoloji Fakültesi, BMT-315 pilot uygulaması).

İşlenen kişisel veriler: Adınız soyadınız, doğum tarihiniz, e-posta adresiniz ve sistemin çalışması için gereken işletim verileri (hesap durumu, işlem zamanları, oturum kayıtları). T.C. kimlik numarası istenmez. Kasalarınıza eklediğiniz varlıklar, kasa adları ve mirasçı adları tarayıcınızda AES-256-GCM ile şifrelenir; sunucu bu içerikleri düz metin olarak hiçbir zaman görmez ve okuyamaz. Ana parolanız sunucuya gönderilmez.

Mirasçılar: Kasa sahibinin kaydettiği mirasçıların e-posta adresleri bildirim göndermek amacıyla düz olarak, adları şifreli olarak saklanır.

Güvenilir kişiler: Kasa sahibinin kaydettiği güvenilir kişilerin adı soyadı, e-posta adresi ve verildiyse telefon numarası düz olarak saklanır. Bu bilgiler kasa açıldığında, anahtar parçalarının toplanabilmesi için o kasanın yetkili mirasçılarına iletilir.

Ölüm belgesi: Yetkili bir mirasçı, kasa sahibinin vefat ettiğini bildirmek için ölüm belgesi (PDF), belgenin barkod numarasını ve ölüm tarihini sunabilir. Belge sunucuda şifreli saklanır; yalnızca Sistem Yöneticisi tarafından, hesap kaydındaki ad soyad ve doğum tarihiyle karşılaştırılmak üzere açılır. Belgenin içeriği karardan veya başvurunun iptalinden 30 gün sonra silinir; belgenin özeti, barkodu, ölüm tarihi ve karar kaydı kalır.

İşleme amaçları: Hesabın oluşturulması ve doğrulanması, oturum güvenliği, yaşam kanıtı hatırlatmaları, ölüm belgesi başvurusunun incelenmesi, mirasçı ve güvenilir kişilere bildirim gönderilmesi, güvenlik ve denetim kayıtlarının tutulması.

Hukuki sebep: KVKK md. 5/1 kapsamında açık rızanız ve md. 5/2-c (sözleşmenin ifası), md. 5/2-f (meşru menfaat).

Aktarım: Kişisel verileriniz yalnızca e-posta iletimi için TLS korumalı SMTP servis sağlayıcısına aktarılır. Yurt dışına aktarım yapılmaz.

Saklama: Veriler hesabınız süresince, ölüm belgesinin içeriği yukarıda belirtilen süreyle saklanır; denetim kayıtları kişisel veri içermez.

Haklarınız (KVKK md. 11): Verilerinizin işlenip işlenmediğini öğrenme, düzeltilmesini veya silinmesini isteme ve itiraz etme haklarına sahipsiniz.

Önemli: Dijital Miras bir vasiyetname yerine geçmez, resmi ölüm tespiti yapmaz ve mirasçılık belgesi düzenlemez. Kasa, yanıtsız kalan 30 günlük onay süreci sonunda veya doğrulanan bir ölüm belgesiyle erişim talebine açılır; kasa içeriğine erişim için mirasçının talebi, erişim yetkisi ve yeterli sayıda güvenilir kişinin parça sunması birlikte gerekir.`;
