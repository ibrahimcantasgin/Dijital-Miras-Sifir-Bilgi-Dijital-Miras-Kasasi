import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';

export default defineConfig(({ mode }) => ({
  plugins: [react()],
  // `vite --mode demo`: arka uç olmadan, tarayıcıdaki sahte API ile çalışır (src/demo/server.ts)
  define: { 'import.meta.env.VITE_DEMO': JSON.stringify(mode === 'demo' ? '1' : '') },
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
}));
