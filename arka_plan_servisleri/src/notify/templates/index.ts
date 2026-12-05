/**
 * Türkçe e-posta şablonları (Dİ-6.1.8, Dİ-6.1.9, Tablo 3.2).
 * Hiçbir iletide kasa içeriği, parça değeri veya parola bulunmaz; e-posta tek başına yetki vermez.
 * MIME: text/plain + text/html, UTF-8.
 */
import { EmailTemplate, type EmailVars } from '@dm/shared';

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

function v(vars: EmailVars, key: string): string {
  const value = vars[key];
  return value === null || value === undefined ? '' : String(value);
}

/** Paragraf listesinden düz metin ve HTML üretir. Bağlantılar [metin](url) yazılır. */
function build(subject: string, paragraphs: string[]): RenderedEmail {
  const footer = ['—', 'Dijital Miras: Sıfır Bilgi Dijital Miras Kasası', LEGAL, 'Bu ileti otomatik gönderilmiştir; yanıtlamayın.'];
  const all = [...paragraphs, '', ...footer];
  const text = all.map((p) => p.replace(/\[([^\]]+)\]\(([^)]+)\)/g, '$1: $2')).join('\n');
  const html =
    '<!doctype html><html lang="tr"><body style="font-family:Arial,sans-serif;color:#1f2937;line-height:1.5">' +
    all
      .map((p) =>
        p === ''
          ? '<br>'
          : `<p>${esc(p).replace(/\[([^\]]+)\]\(([^)]+)\)/g, (_m, t, u) => `<a href="${u}">${t}</a>`)}</p>`,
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
        `[E-postamı doğrula](${app}/dogrula?token=${encodeURIComponent(v(vars, 'token'))})`,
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
        'Bu kayıt, kasa sahibinin yaşam kanıtı süreci dolduğunda kasaya erişim talebi oluşturabilmeniz amacıyla yapılmıştır. Şu anda yapmanız gereken bir işlem yoktur; süreç açıldığında size ayrıca e-posta gönderilir.',
        'Kasa içeriği bu iletide yer almaz ve size bu aşamada açılmaz.',
        `Kişisel verilerinizin işlenmesine ilişkin [aydınlatma metni](${consent}).`,
      ]);
    case EmailTemplate.GUVENILIR_KISI_BILGILENDIRME:
      return build('Dijital Miras: güvenilir kişi olarak belirlendiniz', [
        'Merhaba,',
        `${v(vars, 'ownerEmail')} adresli kullanıcı, Dijital Miras platformunda ${v(vars, 'vaultShortId')} kısa kimlikli dijital kasası için e-posta adresinizi güvenilir kişi olarak kaydetti.`,
        `Kasa sahibi size ${v(vars, 'index')} numaralı anahtar parça kartını (anahtar sürümü ${v(vars, 'keyVersion')}) kendisi iletmiştir. Kartı güvenli bir yerde saklayın; kart tek başına kasayı açmaz.`,
        'Bir mirasçı erişim talebi oluşturduğunda size e-posta gelir; parçanızı yalnızca o zaman portaldan sunarsınız.',
        'Bu ileti parça değerini içermez.',
        `Kişisel verilerinizin işlenmesine ilişkin [aydınlatma metni](${consent}).`,
      ]);
    case EmailTemplate.YASAM_KANITI_HATIRLATMA: {
      const stage = Number(vars.stage ?? 0);
      const intro =
        stage === 0
          ? `Belirlediğiniz yaşam kanıtı süresi doldu (kasa: ${v(vars, 'vaultShortId')}). Bu ileti 30 günlük onay sürecinin ilk hatırlatmasıdır.`
          : `Onay sürecinin ${stage}. günü hatırlatmasıdır (kasa: ${v(vars, 'vaultShortId')}). Kalan süre: ${v(vars, 'daysLeft')} gün.`;
      return build(stage === 0 ? 'Dijital Miras: yaşam kanıtınızı onaylayın' : `Dijital Miras: yaşam kanıtı hatırlatması (${stage}. gün)`, [
        'Merhaba,',
        intro,
        '30 gün içinde onay vermezseniz kasalarınız mirasçılarınızın erişim talebine açılır. Erişim yine de en az K güvenilir kişinin parça sunmasını gerektirir.',
        `Hayattaysanız giriş yapıp "Yaşam Kanıtı" sayfasında ana parolanızla onay verin: [Giriş yap](${app}/giris)`,
        'Bu iletideki bağlantı tek başına onay vermez; onay için ana parolanız gerekir.',
      ]);
    }
    case EmailTemplate.TALEBE_ACIK:
      return build('Dijital Miras: erişim talebi oluşturabilirsiniz', [
        'Merhaba,',
        `${v(vars, 'ownerEmail')} adresli kullanıcının ${v(vars, 'vaultShortId')} kısa kimlikli kasası için 30 günlük onay süreci yanıtsız tamamlandı.`,
        `Mirasçı portalına e-posta kodunuzla girip erişim talebi oluşturabilirsiniz: [Mirasçı portalı](${portal})`,
        'Kasa içeriği, güvenilir kişiler yeterli sayıda parça sunana kadar kapalı kalır.',
      ]);
    case EmailTemplate.SUREC_DURDURULDU:
      return build('Dijital Miras: süreç durduruldu', [
        'Merhaba,',
        `${v(vars, 'ownerEmail')} adresli kasa sahibi yaşam kanıtını onayladı. ${v(vars, 'vaultShortId')} kısa kimlikli kasa için açık erişim talepleri iptal edildi ve sunulmuş parçalar silindi.`,
        'Şu anda yapmanız gereken bir işlem yoktur.',
      ]);
    case EmailTemplate.TALEP_OLUSTURULDU_SAHIP:
      return build('Dijital Miras: kasanız için erişim talebi oluşturuldu', [
        'Merhaba,',
        `${v(vars, 'vaultShortId')} kısa kimlikli kasanız için bir mirasçınız erişim talebi oluşturdu.`,
        `Hayattaysanız giriş yapıp yaşam kanıtı vererek talebi iptal edebilirsiniz: [Giriş yap](${app}/giris)`,
      ]);
    case EmailTemplate.TALEP_OLUSTURULDU_GUVENILIR:
      return build('Dijital Miras: parçanızı sunmanız isteniyor', [
        'Merhaba,',
        `${v(vars, 'ownerEmail')} adresli kullanıcının ${v(vars, 'vaultShortId')} kısa kimlikli kasası için bir mirasçı erişim talebi oluşturdu.`,
        `Güvenilir kişi olarak saklamanız istenen parça kartını portala e-posta kodunuzla girip sunabilirsiniz: [Portal](${portal})`,
        'Parçanız tarayıcınızda talebe özel anahtarla şifrelenir; sunucu ve e-posta parça değerini görmez.',
      ]);
    case EmailTemplate.ERISIME_HAZIR:
      return build('Dijital Miras: talebiniz erişime hazır', [
        'Merhaba,',
        `${v(vars, 'vaultShortId')} kısa kimlikli kasa için yeterli sayıda geçerli parça sunuldu.`,
        `Portala e-posta kodunuzla girin ve talep parolanızla kasa içeriğini tarayıcınızda görüntüleyin: [Mirasçı portalı](${portal})`,
      ]);
    case EmailTemplate.ILK_GORUNTULEME:
      return build('Dijital Miras: kasanız görüntülendi', [
        'Merhaba,',
        `${v(vars, 'vaultShortId')} kısa kimlikli kasanızın içeriği ${v(vars, 'at')} tarihinde bir mirasçınız tarafından ilk kez açıldı.`,
        'Görüntülenmiş içerik geri alınamaz. Hayattaysanız yaşam kanıtı vererek sonraki erişimleri kapatabilirsiniz.',
        `[Giriş yap](${app}/giris)`,
      ]);
    default: {
      const never: never = template;
      throw new Error(`Bilinmeyen şablon: ${String(never)}`);
    }
  }
}

/** Gönderimden sonra outbox'ta tutulmaması gereken değişkenler (kod ve tek kullanımlık bağlantı belirteci) */
export const SENSITIVE_VARS = ['code', 'token'];
