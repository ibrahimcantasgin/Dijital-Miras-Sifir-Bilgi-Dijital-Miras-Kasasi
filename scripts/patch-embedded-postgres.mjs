// embedded-postgres 16.2.0-beta.12'nin Windows paketi ES modülünde __dirname kullanıyor ve yüklenemiyor
// (yalnız Windows'ta; Linux/macOS paketleri etkilenmez). Kurulumdan sonra bu satırı import.meta.url ile değiştirir.
// Yalnız geliştirme/test veritabanını etkiler; üretim PostgreSQL 16.2 sunucusu kullanır. Tekrar çalıştırmak güvenlidir.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';

const file = new URL('../node_modules/@embedded-postgres/windows-x64/dist/index.js', import.meta.url);
if (existsSync(file)) {
  const src = readFileSync(file, 'utf8');
  if (src.includes('__dirname') && !src.includes('fileURLToPath')) {
    const patched =
      "import { fileURLToPath } from 'url';\n" +
      src.replace("import path from 'path';", "import path from 'path';\nconst __dirname = path.dirname(fileURLToPath(import.meta.url));");
    writeFileSync(file, patched);
    console.log('embedded-postgres (windows-x64) yaması uygulandı');
  }
}
