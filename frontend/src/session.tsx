/**
 * Oturum bağlamı. KEK (ana paroladan türetilen anahtar sarmalama anahtarı) ve çözülmüş kasa anahtarları
 * yalnız bellekte tutulur; sayfa yenilenince silinir ve ana parola yeniden istenir. Hiçbir anahtar
 * localStorage, sessionStorage veya çereze yazılmaz.
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { unwrapKey } from '@dm/crypto';
import type { MeResponse, VaultSummary } from '@dm/shared';
import { ApiError, get, post, setUnauthorizedHandler } from './api';

interface SessionValue {
  me: MeResponse | null;
  loading: boolean;
  kek: CryptoKey | null;
  expired: boolean;
  setSession(me: MeResponse, kek?: CryptoKey | null): void;
  setKek(kek: CryptoKey): void;
  refresh(): Promise<void>;
  logout(): Promise<void>;
  /** Kasa anahtarını KEK ile çözer; sürüm değişince önbellek yenilenir */
  vaultKey(v: Pick<VaultSummary, 'id' | 'keyVersion' | 'wrappedKey'>): Promise<CryptoKey>;
  forgetVaultKey(id: string): void;
}

const Ctx = createContext<SessionValue | null>(null);

export function SessionProvider({ children }: { children: ReactNode }) {
  const [me, setMe] = useState<MeResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [kek, setKekState] = useState<CryptoKey | null>(null);
  const [expired, setExpired] = useState(false);
  const keys = useRef(new Map<string, { version: number; key: CryptoKey }>());
  const meRef = useRef<MeResponse | null>(null);
  meRef.current = me;

  const clear = useCallback(() => {
    setMe(null);
    setKekState(null);
    keys.current.clear();
  }, []);

  const refresh = useCallback(async () => {
    try {
      setMe(await get<MeResponse>('/auth/me'));
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) clear();
      else throw e;
    } finally {
      setLoading(false);
    }
  }, [clear]);

  useEffect(() => {
    setUnauthorizedHandler(() => {
      // Yalnız açık bir oturum düştüyse "oturum kapandı" denir; ilk ziyarette 401 olağandır
      if (meRef.current) setExpired(true);
      clear();
    });
    void refresh();
  }, [refresh, clear]);

  const value = useMemo<SessionValue>(
    () => ({
      me,
      loading,
      kek,
      expired,
      setSession(m, k) {
        setExpired(false);
        setMe(m);
        if (k !== undefined) setKekState(k);
      },
      setKek: setKekState,
      refresh,
      async logout() {
        try {
          await post('/auth/logout');
        } finally {
          setExpired(false);
          clear();
        }
      },
      async vaultKey(v) {
        const hit = keys.current.get(v.id);
        if (hit && hit.version === v.keyVersion) return hit.key;
        if (!kek) throw new Error('Kasa kilitli');
        const key = await unwrapKey(v.wrappedKey, kek);
        keys.current.set(v.id, { version: v.keyVersion, key });
        return key;
      },
      forgetVaultKey(id) {
        keys.current.delete(id);
      },
    }),
    [me, loading, kek, expired, refresh, clear],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useSession(): SessionValue {
  const v = useContext(Ctx);
  if (!v) throw new Error('SessionProvider eksik');
  return v;
}
