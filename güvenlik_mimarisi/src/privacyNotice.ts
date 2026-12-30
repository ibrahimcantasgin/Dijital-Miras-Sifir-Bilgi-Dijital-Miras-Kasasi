/**
 * KVKK aydınlatma metni (6698 sayılı Kanun md. 10). Tek kaynak: API, web arayüzü ve demo modu bunu kullanır.
 *
 * Kişisel Verileri Koruma Kurulunun 18.02.2026 tarihli ve 2026/347 sayılı ilke kararı gereği bu metin açık rıza
 * metniyle birleştirilmez. Kullanıcı yalnız “Okudum, anladım” der; “kabul ediyorum”, “onaylıyorum” veya “rıza
 * veriyorum” denmez. Sistemde açık rızaya dayanan bir işleme yoktur; olursa ayrı bir metin ve ayrı bir beyan gerekir.
 *
 * Metin değişirse PRIVACY_NOTICE_VERSION artırılır.
 */
import { CERT_RETENTION_DAYS, PRIVACY_NOTICE_VERSION } from './constants.js';

export interface PrivacyNoticeRow {
  who: string;
  data: string;
  purpose: string;
  basis: string;
}
export interface PrivacyNoticeSection {
  heading: string;
  paragraphs?: string[];
  items?: string[];
  rows?: PrivacyNoticeRow[];
}
export interface PrivacyNotice {
  version: number;
  title: string;
  sections: PrivacyNoticeSection[];
}

export function privacyNotice(contactEmail: string): PrivacyNotice {
  return {
    version: PRIVACY_NOTICE_VERSION,
    title: 'Kişisel Verilerin İşlenmesine İlişkin Aydınlatma Metni',
    sections: [
      {
        heading: 'Bu metin ne içindir?',
        paragraphs: [
          'Anayasa’nın 20. maddesinin üçüncü fıkrası herkese kişisel verilerinin korunmasını isteme ve bu veriler hakkında bilgilendirilme hakkı tanır. Bu metin, 6698 sayılı Kişisel Verilerin Korunması Kanunu’nun (KVKK) 10. maddesindeki aydınlatma yükümlülüğü için hazırlanmıştır.',
          'Metin kasa sahiplerini, mirasçıları ve güvenilir kişileri kapsar. Yalnız bilgi verir: “Okudum, anladım” kutusu açık rıza değildir ve sizden bu ekranda açık rıza istenmez.',
        ],
      },
      {
        heading: 'Veri sorumlusu',
        paragraphs: [
          `Dijital Miras proje ekibi, Gazi Üniversitesi Teknoloji Fakültesi (BMT-315 pilot uygulaması). İletişim: ${contactEmail}`,
        ],
      },
      {
        heading: 'Hangi verileri, neden ve hangi hukuki sebeple işliyoruz?',
        rows: [
          {
            who: 'Kasa sahibi',
            data: 'Ad soyad, doğum tarihi',
            purpose: 'Sunulan ölüm belgesinin doğru kişiye ait olup olmadığını denetlemek',
            basis: 'Sözleşmenin ifası (md. 5/2-c)',
          },
          {
            who: 'Kasa sahibi',
            data: 'E-posta adresi, isterseniz telefon numarası',
            purpose: 'Hesabı açmak, yaşam sayacı uyarılarını göndermek, ölüm belgesi incelenirken size ulaşmak',
            basis: 'Sözleşmenin ifası (md. 5/2-c)',
          },
          {
            who: 'Mirasçı',
            data: 'Kasa sahibinin bildirdiği e-posta adresi',
            purpose: 'Kasa açıldığında haber vermek ve yetkili kişiyi tanımak',
            basis: 'Meşru menfaat (md. 5/2-f)',
          },
          {
            who: 'Güvenilir kişi',
            data: 'Kasa sahibinin bildirdiği ad soyad, e-posta adresi ve varsa telefon numarası',
            purpose: 'Süre dolduğunda anahtar parçasını istemek ve mirasçıyla iletişim kurulmasını sağlamak',
            basis: 'Meşru menfaat (md. 5/2-f)',
          },
          {
            who: 'Ölüm belgesi sunan mirasçı',
            data: 'Ad soyad, telefon, ölüm belgesi, barkod numarası, ölüm tarihi',
            purpose: 'Belgenin doğruluğunu incelemek ve gerekirse size ulaşmak',
            basis: 'Bir hakkın tesisi ve kullanılması (md. 5/2-e)',
          },
          {
            who: 'Herkes',
            data: 'Giriş zamanları, oturum ve işlem kayıtları',
            purpose: 'Hesap güvenliğini sağlamak, kötüye kullanımı önlemek ve incelemek',
            basis: 'Hukuki yükümlülük (md. 5/2-ç, md. 12) ve meşru menfaat (md. 5/2-f)',
          },
        ],
        paragraphs: [
          'T.C. kimlik numarası istenmez. Ölüm belgesinde ölüm nedeni gibi bir sağlık bilgisi varsa yüklemeden önce üzerini kapatın; bu bilgi inceleme için gerekmez.',
        ],
      },
      {
        heading: 'Kasa içeriği',
        paragraphs: [
          'Kasaya eklediğiniz varlıklar, kasa adı ve mirasçı adları tarayıcınızda şifrelenir ve sunucuda şifreli saklanır. Ana parolanız ve güvenilir kişi kartlarındaki kodlar sunucuya düz olarak gönderilmez.',
          'Ölüm belgesi onaylandığında kasanın mirasçılarınıza doğrudan açılabilmesi için kasa anahtarınızın bir kopyası, sistemin açılış anahtarıyla şifrelenmiş olarak saklanır. Bu kopya yalnız ölüm belgesi onaylandıktan sonra çözülür ve yetkili mirasçılarınıza verilir; her açılış denetim günlüğüne yazılır. Açılış anahtarı sunucuda bulunduğu için sistemi işletenlerin kasa içeriğine teknik olarak erişmesi mümkündür. Bu erişim ölüm belgesi onayı dışında kullanılmaz.',
        ],
      },
      {
        heading: 'Verileri nasıl topluyoruz?',
        paragraphs: [
          'Veriler elektronik ortamda, web arayüzündeki formlardan ve oturum kayıtlarından otomatik olarak toplanır. Mirasçı ve güvenilir kişilerin bilgilerini kasa sahibi verir; bu kişilere kayıt sırasında bu metnin bağlantısını içeren bir e-posta gönderilir.',
        ],
      },
      {
        heading: 'Kimlere aktarıyoruz?',
        items: [
          'E-posta gönderim hizmeti: alıcının e-posta adresi ve iletinin metni Google’ın Gmail hizmeti üzerinden iletilir. Google’ın sunucuları yurt dışında bulunabildiği için bu, yurt dışına aktarım sayılabilir (md. 9).',
          'Kasanın yetkili mirasçıları: ölüm belgesi onaylandığında veya yeterli parça toplandığında kasa içeriğini görür; süre dolduğunda güvenilir kişilerin adı, e-posta adresi ve varsa telefonu mirasçılara iletilir.',
          'Sistem yöneticisi: yalnız ölüm belgesi başvurusunu, kimlik karşılaştırma bilgilerini ve iletişim bilgilerini görür; yönetici ekranında kasa içeriği gösterilmez.',
          'Kanunen yetkili kamu kurumları: yalnız usulüne uygun bir talep olursa.',
        ],
      },
      {
        heading: 'Ne kadar saklıyoruz?',
        items: [
          'Hesap, mirasçı ve güvenilir kişi bilgileri: hesap veya ilgili kayıt silinene kadar.',
          `Ölüm belgesinin içeriği ve başvuranın adı ile telefonu: karardan veya başvurunun iptalinden ${CERT_RETENTION_DAYS} gün sonra silinir. Barkod, ölüm tarihi, belgenin özeti ve karar kaydı kalır.`,
          'Denetim kayıtları: değiştirilemez biçimde tutulur; ad, e-posta adresi, parola veya kasa içeriği yazılmaz, yalnız hesap ve kasa numarası yazılır.',
        ],
      },
      {
        heading: 'Verilerinizi nasıl koruyoruz?',
        items: [
          'Kasa içeriği AES-256-GCM ile tarayıcıda şifrelenir; ölüm belgesi sunucuda ayrı bir anahtarla şifreli saklanır.',
          'Ana parolanın kendisi değil, ondan türetilmiş ve ayrıca özetlenmiş bir doğrulama değeri saklanır.',
          'Her rol yalnız kendi işi için gereken veriye erişir. Yöneticinin belgeyi her açışı denetim günlüğüne yazılır.',
          'Hatalı giriş denemeleri sınırlanır, hareketsiz oturumlar kapatılır.',
          'Bir veri ihlali olursa Kurul’a ve ilgili kişilere bildirim yapılır (md. 12/5).',
        ],
      },
      {
        heading: 'Haklarınız',
        paragraphs: [
          'KVKK’nın 11. maddesine göre şunları isteyebilirsiniz:',
        ],
        items: [
          'Verinizin işlenip işlenmediğini, amacını ve amacına uygun kullanılıp kullanılmadığını öğrenmek',
          'Verinizin yurt içinde veya yurt dışında kimlere aktarıldığını bilmek',
          'Eksik veya yanlış verinin düzeltilmesini; şartları varsa silinmesini veya yok edilmesini istemek ve bunun aktarılan kişilere bildirilmesini sağlamak',
          'Yalnız otomatik sistemlerle yapılan analiz sonucunda aleyhinize çıkan bir sonuca itiraz etmek',
          'Kanuna aykırı işleme nedeniyle zarara uğrarsanız zararın giderilmesini istemek',
        ],
      },
      {
        heading: 'Nasıl başvurursunuz?',
        paragraphs: [
          `Talebinizi sistemde kayıtlı e-posta adresinizden ${contactEmail} adresine gönderin. Talebiniz en geç 30 gün içinde ücretsiz sonuçlandırılır (md. 13). Yanıt yetersizse veya gelmezse Kişisel Verileri Koruma Kurulu’na şikâyette bulunabilirsiniz (md. 14).`,
        ],
      },
      {
        heading: 'Önemli not',
        paragraphs: ['Dijital Miras bir vasiyetname yerine geçmez, resmi ölüm tespiti yapmaz ve mirasçılık belgesi düzenlemez.'],
      },
    ],
  };
}
