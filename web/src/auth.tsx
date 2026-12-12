import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { api, ApiError, type Me } from './api';

interface AuthCtx { me: Me | null; loading: boolean; setMe: (m: Me | null) => void; refresh: () => Promise<void> }
const Ctx = createContext<AuthCtx>(null!);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [me, setMe] = useState<Me | null>(null);
  const [loading, setLoading] = useState(true);
  const refresh = useCallback(async () => {
    try { setMe(await api.get<Me>('/me')); }
    catch (e) { if (e instanceof ApiError && e.status === 401) setMe(null); else throw e; }
    finally { setLoading(false); }
  }, []);
  useEffect(() => { refresh(); }, [refresh]);
  return <Ctx.Provider value={{ me, loading, setMe, refresh }}>{children}</Ctx.Provider>;
}

export const useAuth = () => useContext(Ctx);
/** For pages behind login: me is always set there. */
export const useMe = () => useContext(Ctx).me!;
