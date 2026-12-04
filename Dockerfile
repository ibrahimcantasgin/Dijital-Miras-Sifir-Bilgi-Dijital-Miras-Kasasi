# Tek imaj: API + zamanlayıcı + derlenmiş web arayüzü (Node.js 20.11.0 LTS).
# Aynı imaj test sunucusunda ve staging'de kullanılır (NFR-5.3.x).
FROM node:20.11.0-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json tsconfig.base.json ./
COPY scripts ./scripts
COPY güvenlik_mimarisi/package.json güvenlik_mimarisi/
COPY kriptografi/package.json kriptografi/
COPY arka_plan_servisleri/package.json arka_plan_servisleri/
COPY backend/package.json backend/
COPY frontend/package.json frontend/
RUN npm ci --no-audit --no-fund
COPY . .
RUN npm run build -w @dm/web

FROM node:20.11.0-bookworm-slim
ENV NODE_ENV=production
WORKDIR /app
COPY --from=build /app /app
RUN useradd --system --uid 10001 dm && chown -R dm /app
USER dm
ENV WEB_DIST=/app/frontend/dist PORT=3000
EXPOSE 3000
# TypeScript kaynakları depodaki tsx 4.19.1 ile çalıştırılır (derleme adımı yok)
CMD ["node_modules/.bin/tsx", "backend/src/server.ts"]
