/** Sahip sayfalarının ortak kasa yükleme kancası: kasa listesini alır, adları tarayıcıda çözer. */
import { useCallback, useEffect, useState } from 'react';
import { openText, sealText } from '@dm/crypto';
import type { VaultDetail, VaultSummary } from '@dm/shared';
import { get, errorText } from './api';
import { useSession } from './session';

export interface OpenVault extends VaultSummary {
  name: string;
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

export function useVault(id: string) {
  const { vaultKey } = useSession();
  const [vault, setVault] = useState<(VaultDetail & { name: string; key: CryptoKey }) | null>(null);
  const [error, setError] = useState<string | null>(null);
  const reload = useCallback(async () => {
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
    void reload();
  }, [reload]);
  return { vault, error, reload, setVault };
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

export const LOCKED = ['ONAY_SURECINDE', 'TALEBE_ACIK'];
export const lockedMessage =
  'Kasa onay sürecinde veya talebe açık olduğu için değişiklik yapılamaz. Yaşam kanıtı vererek süreci durdurabilirsiniz.';
