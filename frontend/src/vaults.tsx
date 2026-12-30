/**
 * Sahip sayfalarının ortak kasa kancaları: kasa listesini alır, adları tarayıcıda çözer.
 * Figma'da Mirasçılar / Güvenilir Kişiler ekranları tek kasa üzerinde çalışır; seçili kasa burada tutulur
 * (yalnız bellekte; birden çok kasa varsa sayfa başlığındaki seçiciyle değiştirilir).
 */
import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import { openText, sealForRelease, sealText } from '@dm/crypto';
import { K_MIN, type ReleaseKeyResponse, type VaultDetail, type VaultSummary } from '@dm/shared';
import { get, put, errorText } from './api';
import { useSession } from './session';

export interface OpenVault extends VaultSummary {
  name: string;
}

/** Kasa anahtarının belge yolu kopyası: ölüm belgesi onaylanınca kasa mirasçılara doğrudan açılır */
export async function releaseCopy(key: CryptoKey): Promise<string> {
  return sealForRelease(key, (await get<ReleaseKeyResponse>('/release-key')).publicKey);
}

export function useVaults() {
  const { vaultKey } = useSession();
  const [vaults, setVaults] = useState<OpenVault[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const reload = useCallback(async () => {
    try {
      const list = await get<VaultSummary[]>('/vaults');
      const open = await Promise.all(
        list.map(async (v) => {
          try {
            return { ...v, name: await openText(v.nameEnc, await vaultKey(v)) };
          } catch {
            return { ...v, name: `Kasa ${v.shortId}` };
          }
        }),
      );
      setVaults(open);
      // Eski sürümde oluşturulmuş kasada kopya yoktur; sahip girince sessizce tamamlanır, olmazsa sonraki yüklemede denenir
      for (const v of list) {
        if (!v.releaseReady && !LOCKED.includes(v.state)) {
          await put(`/vaults/${v.id}/release-key`, { keyVersion: v.keyVersion, releaseKey: await releaseCopy(await vaultKey(v)) }).catch(() => undefined);
        }
      }
      setError(null);
    } catch (e) {
      setError(errorText(e));
    }
  }, [vaultKey]);
  useEffect(() => {
    void reload();
  }, [reload]);
  return { vaults, error, reload };
}

export function useVault(id: string | null | undefined) {
  const { vaultKey } = useSession();
  const [vault, setVault] = useState<(VaultDetail & { name: string; key: CryptoKey }) | null>(null);
  const [error, setError] = useState<string | null>(null);
  const reload = useCallback(async () => {
    if (!id) return;
    try {
      const v = await get<VaultDetail>(`/vaults/${id}`);
      const key = await vaultKey(v);
      setVault({ ...v, key, name: await openText(v.nameEnc, key) });
      setError(null);
    } catch (e) {
      setError(errorText(e));
    }
  }, [id, vaultKey]);
  useEffect(() => {
    setVault((cur) => (cur && cur.id !== id ? null : cur));
    void reload();
  }, [reload, id]);
  return { vault, error, reload, setVault };
}

// ---------- Seçili kasa ----------
let selectedId: string | null = null;
const listeners = new Set<() => void>();
export function selectVault(id: string | null) {
  selectedId = id;
  listeners.forEach((l) => l());
}
function useSelectedId() {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => selectedId,
  );
}

/** Kasa listesi + seçili kasa (seçim yoksa ilk kasa) */
export function useCurrentVault() {
  const { vaults, error } = useVaults();
  const sel = useSelectedId();
  const current = vaults?.find((v) => v.id === sel) ?? vaults?.[0] ?? null;
  return { vaults, error, currentId: current?.id ?? null, current };
}

export function VaultSwitcher({ vaults, currentId }: { vaults: OpenVault[] | null; currentId: string | null }) {
  if (!vaults || vaults.length < 2) return null;
  return (
    <label className="vault-select">
      <span className="small muted">Kasa</span>
      <select value={currentId ?? ''} onChange={(e) => selectVault(e.target.value)}>
        {vaults.map((v) => (
          <option key={v.id} value={v.id}>
            {v.name}
          </option>
        ))}
      </select>
    </label>
  );
}

/** Şifreli adı çözer; çözülemezse yer tutucu döndürür */
export async function openName(sealed: string, key: CryptoKey, fallback = '—'): Promise<string> {
  try {
    return await openText(sealed, key);
  } catch {
    return fallback;
  }
}

export { sealText };

export const LOCKED = ['TALEBE_ACIK'];
export const lockedMessage =
  'Kasa mirasçılara açıldığı için değişiklik yapılamaz. Yaşam Kanıtı sayfasından hayatta olduğunu onaylarsan kasa yeniden kapanır.';

/** Kasa HAZIR olmak için eksikler (Figma 01: "Eksik: en az 1 yetkili mirasçı ve parça dağıtımı.") */
export function missingForReady(v: Pick<VaultSummary, 'state' | 'assetCount' | 'activeHeirCount' | 'n' | 'deliveredShareCount'>): string[] {
  if (v.state !== 'TASLAK') return [];
  const m: string[] = [];
  if (v.assetCount < 1) m.push('en az 1 varlık');
  if (v.activeHeirCount < 1) m.push('en az 1 yetkili mirasçı');
  if (!v.n) m.push('parça dağıtımı');
  else if (v.deliveredShareCount < v.n) m.push('tüm parça kartlarının teslimi');
  return m;
}

/** HAZIR olma koşulları ve sağlanıp sağlanmadıkları (sunucudaki readiness.ts ile aynı kural) */
export function readinessChecklist(v: Pick<VaultSummary, 'assetCount' | 'activeHeirCount' | 'n' | 'deliveredShareCount'>): { ok: boolean; text: string; to: string; action: string }[] {
  const n = v.n ?? 0;
  return [
    { ok: v.assetCount >= 1, text: 'En az 1 varlık', to: 'varlik-ekle', action: 'Varlık ekle' },
    { ok: v.activeHeirCount >= 1, text: 'En az 1 yetkili mirasçı', to: '/mirascilar', action: 'Mirasçılara git' },
    { ok: n >= K_MIN, text: `En az ${K_MIN} güvenilir kişi`, to: '/guvenilir-kisiler', action: 'Güvenilir kişilere git' },
    {
      ok: n >= K_MIN && v.deliveredShareCount >= n,
      text: n ? `Bütün parçalar bizzat teslim edildi (${v.deliveredShareCount} / ${n})` : 'Bütün parçalar bizzat teslim edildi',
      to: '/guvenilir-kisiler',
      action: 'Teslimleri tamamla',
    },
  ];
}
