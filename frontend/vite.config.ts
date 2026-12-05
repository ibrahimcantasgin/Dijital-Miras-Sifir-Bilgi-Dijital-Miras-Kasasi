import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      // secrets.js-grempe UMD paketi CommonJS dalında require("crypto") çağırır; tarayıcıda Web Crypto'ya yönlendirilir
      crypto: fileURLToPath(new URL('./src/shims/crypto.ts', import.meta.url)),
    },
  },
  optimizeDeps: {
    include: ['secrets.js-grempe', 'hash-wasm'],
  },
  server: {
    port: 5173,
    proxy: { '/api': 'http://localhost:3000' },
  },
  build: {
    target: 'es2022',
    sourcemap: false,
  },
});
