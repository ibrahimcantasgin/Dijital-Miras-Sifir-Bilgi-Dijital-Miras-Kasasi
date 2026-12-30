/**
 * Türkçe e-posta şablonları (Dİ-6.1.8, Dİ-6.1.9, Tablo 3.2).
 * Hiçbir iletide kasa içeriği, parça değeri veya parola bulunmaz; e-posta tek başına yetki vermez.
 * MIME: text/plain + text/html, UTF-8.
 */
import { EmailTemplate, LIVENESS_DAYS, type EmailVars } from '@dm/shared';

export interface RenderedEmail {
  subject: string;
  text: string;
  html: string;
}

export interface RenderContext {
  appUrl: string;
}

const LEGAL =
  'Dijital Miras bir vasiyetname yerine geçmez, resmi ölüm tespiti yapmaz ve mirasçılık belgesi düzenlemez.';

function esc(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}

/** Satırlara bölünmüş değişken (güvenilir kişi listesi) */
function lines(vars: EmailVars, key: string): string[] {
  return String(vars[key] ?? '').split('\n').filter(Boolean).map((l) => v({ l }, 'l'));
}

function v(vars: EmailVars, key: string): string {
  const value = vars[key];
  // Satır sonu dahil kontrol karakterleri boşluğa çevrilir; çok satırlı liste için lines() kullanılır
  // eslint-disable-next-line no-control-regex
  return value === null || value === undefined ? '' : String(value).replace(/[\u0000-\u001f\u007f]/g, ' ');
}

/**
 * Bağlantı işareti. Kontrol karakterleri kullanılır ve v() bunları değişkenlerden ayıklar; böylece ad, telefon veya
 * ret nedeni gibi kullanıcı metni iletide bağlantı oluşturamaz.
 */
const link = (label: string, url: string) => `\u0001${label}\u0002${url}\u0003`;
const LINK_RE = /\u0001([^\u0001-\u0003]*)\u0002([^\u0001-\u0003]*)\u0003/g;

/** Paragraf listesinden düz metin ve HTML üretir. */
function build(subject: string, paragraphs: string[]): RenderedEmail {
  const footer = ['—', 'Dijital Miras: Sıfır Bilgi Dijital Miras Kasası', LEGAL, 'Bu ileti otomatik gönderilmiştir; yanıtlamayın.'];
  const all = [...paragraphs, '', ...footer];
  const text = all.map((p) => p.replace(LINK_RE, '$1: $2')).join('\n');
  const html =
    '<!doctype html><html lang="tr"><body style="font-family:Arial,sans-serif;color:#1f2937;line-height:1.5">' +
    all
      .map((p) =>
        p === ''
          ? '<br>'
          : `<p>${esc(p).replace(LINK_RE, (_m, t, u) => `<a href="${u}">${t}</a>`)}</p>`,
      )
      .join('') +
    '</body></html>';
  return { subject, text, html };
}

export function renderEmail(template: EmailTemplate, vars: EmailVars, ctx: RenderContext): RenderedEmail {
  const app = ctx.appUrl.replace(/\/$/, '');
  const portal = `${app}/portal`;
  const consent = `${app}/aydinlatma`;
  switch (template) {
    case EmailTemplate.EPOSTA_DOGRULAMA:
      return build('Dijital Miras: e-posta adresinizi doğrulayın', [
        'Merhaba,',
        'Dijital Miras hesabınızı etkinleştirmek için aşağıdaki bağlantıyı açın. Bağlantı tek kullanımlıktır ve 24 saat geçerlidir.',
        `${link('E-postamı doğrula', `${app}/dogrula?token=${encodeURIComponent(v(vars, 'token'))}`)}`,
        'Bu hesabı siz oluşturmadıysanız iletiyi yok sayabilirsiniz.',
      ]);
    case EmailTemplate.OTP_KODU:
      return build('Dijital Miras giriş kodunuz', [
        'Merhaba,',
        `Dijital Miras portalı giriş kodunuz: ${v(vars, 'code')}`,
        'Kod 10 dakika geçerlidir ve yalnızca bir kez kullanılabilir. Kodu kimseyle paylaşmayın.',
        'Bu girişi siz istemediyseniz iletiyi yok sayabilirsiniz.',
      ]);
    case EmailTemplate.MIRASCI_BILGILENDIRME:
      return build('Dijital Miras: mirasçı olarak belirlendiniz', [
        'Merhaba,',
        `${v(vars, 'ownerEmail')} adresli kullanıcı, Dijital Miras platformunda ${v(vars, 'vaultShortId')} kısa kimlikli dijital kasası için e-posta adresinizi mirasçı olarak kaydetti.`,
        'Bu kayıt, kasa açıldığında erişim talebi oluşturabilmeniz amacıyla yapılmıştır. Kasa iki yoldan açılır: kasa sahibi ' +
          `${LIVENESS_DAYS} gün boyunca sisteme girmezse güvenilir kişilerin anahtar parçalarıyla ya da sunduğunuz ölüm belgesi doğrulanırsa doğrudan. ` +
          'Açıldığında size ayrıca e-posta gönderilir.',
        'Kasa içeriği bu iletide yer almaz ve size bu aşamada açılmaz.',
        `Kişisel verilerinizin işlenmesine ilişkin ${link('aydınlatma metni', consent)}.`,
      ]);
    case EmailTemplate.GUVENILIR_KISI_BILGILENDIRME:
      return build('Dijital Miras: güvenilir kişi olarak belirlendiniz', [
        'Merhaba,',
        `${v(vars, 'ownerEmail')} adresli kullanıcı, Dijital Miras platformunda ${v(vars, 'vaultShortId')} kısa kimlikli dijital kasası için e-posta adresinizi güvenilir kişi olarak kaydetti.`,
        `Kasa sahibi size ${v(vars, 'index')} numaralı anahtar parça kartını (anahtar sürümü ${v(vars, 'keyVersion')}) kendisi iletmiştir. Kartı güvenli bir yerde saklayın; kart tek başına kasayı açmaz.`,
        'Parçanız gerektiğinde size e-posta gelir; parçanızı yalnızca o zaman portaldan sunarsınız. Adınız, e-posta adresiniz ve verildiyse telefonunuz bu aşamada yetkili mirasçılara iletilir.',
        'Bu ileti parça değerini içermez.',
        `Kişisel verilerinizin işlenmesine ilişkin ${link('aydınlatma metni', consent)}.`,
      ]);
    case EmailTemplate.YASAM_KANITI_HATIRLATMA: {
      const left = Number(vars.daysLeft ?? 0);
      return build(`Dijital Miras: yaşam sayacınızda ${left} gün kaldı`, [
        'Merhaba,',
        `${LIVENESS_DAYS} günlük yaşam sayacınızın dolmasına ${left} gün kaldı.`,
        `Sayacı sıfırlamak için sisteme giriş yapmanız yeterlidir: ${link('Giriş yap', `${app}/giris`)}`,
        'Süre dolana kadar giriş yapmazsanız mirasçılarınıza ve güvenilir kişilerinize haber verilir. Belirlediğiniz sayıda güvenilir kişi anahtar parçasını sunarsa kasalarınız yetkili mirasçılarınıza açılır.',
        'Bu iletideki bağlantı tek başına sayacı sıfırlamaz; ana parolanızla giriş yapmanız gerekir.',
      ]);
    }
    case EmailTemplate.BELGE_BASVURUSU_SAHIP:
      return build('Dijital Miras: vefat ettiğinize dair belge sunuldu', [
        'Merhaba,',
        'Bir mirasçınız, vefat ettiğinizi bildiren bir ölüm belgesi sundu. Yaşam sayacınız durduruldu ve belge sistem yöneticisi tarafından inceleniyor.',
        `Bu doğru değilse hemen giriş yapın; giriş yaptığınız anda başvuru iptal edilir: ${link('Giriş yap', `${app}/giris`)}`,
        'Belge onaylanırsa yetkili mirasçısı olan bütün kasalarınız beklemeden açılır.',
        'Bu iletideki bağlantı tek başına başvuruyu iptal etmez; ana parolanızla giriş yapmanız gerekir.',
      ]);
    case EmailTemplate.BELGE_REDDEDILDI:
      return build('Dijital Miras: ölüm belgesi başvurunuz reddedildi', [
        'Merhaba,',
        `${v(vars, 'ownerEmail')} adresli kasa sahibi için sunduğunuz ölüm belgesi onaylanmadı.`,
        `Ret nedeni: ${v(vars, 'reason')}`,
        `Kasalar kapalı kaldı ve yaşam sayacı kaldığı yerden devam ediyor. Eksiği giderip portaldan yeniden başvurabilirsiniz: ${link('Mirasçı portalı', portal)}`,
      ]);
    case EmailTemplate.BELGEYLE_ACILDI:
      return build('Dijital Miras: ölüm belgesi onaylandı, kasalar açıldı', [
        'Merhaba,',
        `${v(vars, 'ownerEmail')} adresli kasa sahibi için sunulan ölüm belgesi doğrulandı. Yetkili olduğunuz kasalar açıldı: ${v(vars, 'vaults')}.`,
        `Portala e-posta kodunuzla girip “Kasayı aç”a basmanız yeterlidir: ${link('Mirasçı portalı', portal)}`,
        'Güvenilir kişilerin bir işlem yapması gerekmez.',
      ]);
    case EmailTemplate.KASALAR_ACILDI_SAHIP:
      return build('Dijital Miras: kasalarınız mirasçılarınıza açıldı', [
        'Merhaba,',
        vars.trigger === 'OLUM_BELGESI'
          ? `Hakkınızda sunulan ölüm belgesi onaylandığı için şu kasalarınız açıldı: ${v(vars, 'vaults')}.`
          : `${LIVENESS_DAYS} gün boyunca giriş yapmadığınız için şu kasalarınızda anahtar toplama aşaması başladı: ${v(vars, 'vaults')}.`,
        `Hayattaysanız hemen giriş yapın. Giriş yaptığınız anda kasalar yeniden kapanır ve talepler iptal edilir: ${link('Giriş yap', `${app}/giris`)}`,
        'Kapanmadan önce görüntülenmiş içerik geri alınamaz.',
      ]);
    case EmailTemplate.TALEBE_ACIK: {
      const contacts = lines(vars, 'trustees');
      return build('Dijital Miras: kasa açılış aşamasında', [
        'Merhaba,',
        `${v(vars, 'ownerEmail')} adresli kullanıcı ${LIVENESS_DAYS} gün boyunca sisteme girmediği için ${v(vars, 'vaultShortId')} kısa kimlikli kasası erişim talebine açıldı.`,
        `1. Portala e-posta kodunuzla girip talep parolanızı belirleyin ve erişim talebi oluşturun: ${link('Mirasçı portalı', portal)}`,
        '2. Aşağıdaki güvenilir kişilerden anahtar parçalarını portala girmelerini isteyin:',
        ...contacts.map((c) => `• ${c}`),
        'Kasa içeriği, güvenilir kişiler yeterli sayıda parça sunana kadar kapalı kalır. Güvenilir kişiler içeriği göremez.',
        'Kasa sahibi vefat ettiyse ve elinizde ölüm belgesi varsa portaldan belgeyi de sunabilirsiniz; onaylanırsa güvenilir kişiler beklenmez.',
      ]);
    }
    case EmailTemplate.PARCA_GIR_CAGRISI:
      return build('Dijital Miras: anahtar parçanızı girmeniz bekleniyor', [
        'Merhaba,',
        `${v(vars, 'ownerEmail')} adresli kasa sahibinin ${LIVENESS_DAYS} günlük yaşam sayacı doldu ve ${v(vars, 'vaultShortId')} kısa kimlikli kasası erişim talebine açıldı.`,
        `Güvenilir kişi olarak sakladığınız parça kartındaki kodu portala girmeniz bekleniyor: ${link('Portal', portal)}`,
        'Kod, bir mirasçı erişim talebi oluşturduğunda girilebilir. Portalda henüz açık talep görünmüyorsa talep oluştuğunda size yeniden e-posta gelir.',
        'Parçanız tarayıcınızda şifrelenir; sunucu ve e-posta parça değerini görmez. Kasa içeriği size gösterilmez.',
      ]);
    case EmailTemplate.SUREC_DURDURULDU:
      return build('Dijital Miras: süreç durduruldu', [
        'Merhaba,',
        `${v(vars, 'ownerEmail')} adresli kasa sahibi sisteme giriş yaptı. Açılış süreci durduruldu (kasa: ${v(vars, 'vaults')}); varsa ölüm belgesi başvurusu ve erişim talepleri iptal edildi, sunulmuş parçalar silindi.`,
        'Şu anda yapmanız gereken bir işlem yoktur.',
      ]);
    case EmailTemplate.TALEP_OLUSTURULDU_SAHIP:
      return build('Dijital Miras: kasanız için erişim talebi oluşturuldu', [
        'Merhaba,',
        `${v(vars, 'vaultShortId')} kısa kimlikli kasanız için bir mirasçınız erişim talebi oluşturdu.`,
        `Hayattaysanız giriş yapmanız yeterlidir; talep iptal edilir: ${link('Giriş yap', `${app}/giris`)}`,
      ]);
    case EmailTemplate.TALEP_OLUSTURULDU_GUVENILIR:
      return build('Dijital Miras: parçanızı sunmanız isteniyor', [
        'Merhaba,',
        `${v(vars, 'ownerEmail')} adresli kullanıcının ${v(vars, 'vaultShortId')} kısa kimlikli kasası için bir mirasçı erişim talebi oluşturdu.`,
        `Güvenilir kişi olarak saklamanız istenen parça kartını portala e-posta kodunuzla girip sunabilirsiniz: ${link('Portal', portal)}`,
        'Parçanız tarayıcınızda talebe özel anahtarla şifrelenir; sunucu ve e-posta parça değerini görmez.',
      ]);
    case EmailTemplate.KASA_ACILDI:
      return build('Dijital Miras: kasa açıldı', [
        'Merhaba,',
        `${v(vars, 'vaultShortId')} kısa kimlikli kasa için yeterli sayıda geçerli parça sunuldu ve kasa açıldı.`,
        vars.claim === 'HAZIR'
          ? `Portala e-posta kodunuzla girin ve talep parolanızla kasa içeriğini tarayıcınızda görüntüleyin: ${link('Mirasçı portalı', portal)}`
          : vars.claim === 'BEKLIYOR'
            ? `Sizin talebiniz için parçalar henüz tamamlanmadı; tamamlandığında ayrıca e-posta alırsınız: ${link('Mirasçı portalı', portal)}`
            : `İçeriği görebilmek için önce kendi erişim talebinizi oluşturmanız gerekir: ${link('Mirasçı portalı', portal)}`,
      ]);
    case EmailTemplate.ERISIME_HAZIR:
      return build('Dijital Miras: talebiniz erişime hazır', [
        'Merhaba,',
        `${v(vars, 'vaultShortId')} kısa kimlikli kasa için yeterli sayıda geçerli parça sunuldu.`,
        `Portala e-posta kodunuzla girin ve talep parolanızla kasa içeriğini tarayıcınızda görüntüleyin: ${link('Mirasçı portalı', portal)}`,
      ]);
    case EmailTemplate.ILK_GORUNTULEME:
      return build('Dijital Miras: kasanız görüntülendi', [
        'Merhaba,',
        `${v(vars, 'vaultShortId')} kısa kimlikli kasanızın içeriği ${v(vars, 'at')} tarihinde bir mirasçınız tarafından ilk kez açıldı.`,
        'Görüntülenmiş içerik geri alınamaz. Hayattaysanız giriş yaparak sonraki erişimleri kapatabilirsiniz.',
        `${link('Giriş yap', `${app}/giris`)}`,
      ]);
    default: {
      const never: never = template;
      throw new Error(`Bilinmeyen şablon: ${String(never)}`);
    }
  }
}

/** Gönderimden sonra outbox'ta tutulmaması gereken değişkenler: kod, tek kullanımlık belirteç, güvenilir kişi iletişim bilgisi, ret nedeni */
export const SENSITIVE_VARS = ['code', 'token', 'trustees', 'reason'];
