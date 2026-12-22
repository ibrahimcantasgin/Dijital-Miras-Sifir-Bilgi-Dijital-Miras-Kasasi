/**
 * Deneme amaçlı, tek sayfalık sade PDF. Gerçek belgeye benzememesi için yalnız uyarı metni içerir: logo, barkod, kişi
 * veya kurum bilgisi yoktur.
 */
const hex = (s: string) => `<${Buffer.from(s, 'latin1').toString('hex')}>`;

/**
 * Bir satır yazar. Yerleşik Helvetica'nın yedek yazı tiplerinde İ ve ş bulunmayabilir; bu harfler, her görüntüleyicide
 * çıksın diye temel harf ile üstüne/altına konan nokta ve çengelden oluşturulur. Seçilen metin ActualText'ten okunur.
 */
function line(text: string, size: number, y: number): string {
  const actual = Buffer.from(`\ufeff${text}`, 'utf16le').swap16().toString('hex');
  const parts = text.split(/([İış])/).map((p) => {
    if (p === 'İ') return `${hex('I')} Tj [278] TJ ${(size * 0.6).toFixed(1)} Ts ${hex('.')} Tj 0 Ts`;
    if (p === 'ş') return `${hex('s')} Tj [445] TJ ${hex('\u00b8')} Tj [-112] TJ`;
    if (p === 'ı') return '<81> Tj';
    return p ? `${hex(p)} Tj` : '';
  });
  return `/Span << /ActualText <${actual}> >> BDC BT /F1 ${size} Tf 90 ${y} Td ${parts.join(' ')} ET EMC`;
}

export function samplePdf(): Buffer {
  const content = [
    '0.75 0.1 0.1 rg',
    line('ÖRNEKTİR, GEÇERSİZDİR', 30, 460),
    '0.2 g',
    line('Dijital Miras uygulamasını denemek için üretilmiştir.', 13, 420),
    line('Resmî belge yerine geçmez, hiçbir kişi hakkında bilgi içermez.', 13, 400),
  ].join('\n');
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
    `<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding << /Type /Encoding /BaseEncoding /WinAnsiEncoding /Differences [129 /dotlessi] >> >>`,
  ];
  let out = '%PDF-1.4\n';
  const offsets = objects.map((o, i) => {
    const at = out.length;
    out += `${i + 1} 0 obj\n${o}\nendobj\n`;
    return at;
  });
  const xref = out.length;
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`;
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, 'latin1');
}
