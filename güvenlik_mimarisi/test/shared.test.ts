import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { parse } from 'yaml';
import {
  ERROR_MESSAGES,
  ErrorCode,
  formatDateTr,
  isValidThreshold,
  normalizeEmail,
  sortTr,
  vaultShortId,
} from '../src/index.js';

describe('ortak sabitler', () => {
  it('Dİ-6.1.11: e-posta yerel ayardan bağımsız küçük harfe çevrilir', () => {
    expect(normalizeEmail(' INFO@Ornek.COM ')).toBe('info@ornek.com');
    expect(normalizeEmail('AYSE@ornek.com')).toBe(normalizeEmail('ayse@ornek.com'));
  });

  it('BR-03 / FR-4.4.1: eşik denetimi', () => {
    expect(isValidThreshold(1, 3)).toBe(false);
    expect(isValidThreshold(4, 3)).toBe(false);
    expect(isValidThreshold(3, 11)).toBe(false);
    expect(isValidThreshold(2, 2)).toBe(true);
    expect(isValidThreshold(3, 5)).toBe(true);
  });

  it('Dİ-6.1.10: 23:30 UTC → 02:30 İstanbul, GG.AA.YYYY SS:DD', () => {
    expect(formatDateTr('2026-12-03T23:30:00Z')).toBe('04.12.2026 02:30');
  });

  it('Dİ-6.1.10: Türkçe alfabeyle sıralama', () => {
    expect(sortTr(['Dilek', 'Çiğdem', 'Cem'], (s) => s)).toEqual(['Cem', 'Çiğdem', 'Dilek']);
  });

  it('kasa kısa kimliği 8 büyük onaltılık karakter', () => {
    expect(vaultShortId('a1b2c3d4-e5f6-7890-abcd-ef0123456789')).toBe('A1B2C3D4');
  });

  it('her hata kodunun Türkçe mesajı var', () => {
    for (const code of Object.values(ErrorCode)) expect(ERROR_MESSAGES[code]).toBeTruthy();
  });
});

describe('openapi.yaml', () => {
  const spec = parse(readFileSync(new URL('../openapi.yaml', import.meta.url), 'utf8'));

  it('geçerli OpenAPI 3 belgesi ve tüm $ref hedefleri mevcut', () => {
    expect(spec.openapi).toMatch(/^3\./);
    const text = readFileSync(new URL('../openapi.yaml', import.meta.url), 'utf8');
    for (const [, name] of text.matchAll(/\$ref: '#\/components\/(?:schemas|responses|parameters)\/([A-Za-z0-9]+)'/g)) {
      const found = spec.components.schemas[name] || spec.components.responses[name] || spec.components.parameters[name];
      expect(found, name).toBeTruthy();
    }
  });

  it('plandaki uç noktaların tümü sözleşmede', () => {
    const required = [
      'post /auth/register', 'post /auth/verify-email', 'post /auth/login', 'post /auth/logout', 'post /auth/reauth',
      'post /auth/otp/request', 'post /auth/otp/verify', 'get /vaults', 'post /vaults', 'get /vaults/{id}',
      'get /vaults/{id}/assets', 'post /vaults/{id}/assets', 'post /vaults/{id}/heirs',
      'put /vaults/{id}/heirs/{hid}/grant', 'delete /vaults/{id}/heirs/{hid}/grant', 'put /vaults/{id}/threshold',
      'post /vaults/{id}/shares', 'post /vaults/{id}/shares/{idx}/delivered', 'put /vaults/{id}/rekey',
      'get /liveness/status', 'post /liveness/confirm', 'put /settings/interval', 'put /account/password',
      'get /portal/vaults', 'post /claims', 'get /claims/{id}', 'post /claims/{id}/submissions',
      'get /claims/{id}/package', 'get /admin/audit',
    ];
    for (const r of required) {
      const [method, path] = r.split(' ');
      expect(spec.paths[path]?.[method], r).toBeTruthy();
    }
  });
});
