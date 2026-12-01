import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { supabase, setRememberMe } from '../lib/supabase';
import type { User } from '../types';

type Role = 'ADMIN' | 'OPERATOR';

// Authorisation lives in app_metadata, which only the service role can write.
// user_metadata is user-editable, so it is a display-only fallback.
function roleFrom(account: {
  app_metadata?: Record<string, unknown>;
  user_metadata?: Record<string, unknown>;
}): Role {
  const raw = account.app_metadata?.role ?? account.user_metadata?.role;
  return raw === 'ADMIN' ? 'ADMIN' : 'OPERATOR';
}

function toUser(account: {
  id: string;
  email?: string | null;
  app_metadata?: Record<string, unknown>;
  user_metadata?: Record<string, unknown>;
}): User {
  return {
    id: account.id,
    username: account.email ?? account.id,
    role: roleFrom(account),
    createdAt: new Date().toISOString(),
  };
}

interface AuthContextValue {
  user: User | null;
  token: string | null;
  loading: boolean;
  login: (username: string, password: string, remember?: boolean) => Promise<void>;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [token, setToken] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    // Supabase stores the session itself (see the auth storage adapter in
    // lib/supabase) and emits INITIAL_SESSION on subscribe, so this restores a
    // remembered sign-in after a reload and also handles refreshes and sign-out.
    const { data: subscription } = supabase.auth.onAuthStateChange((_event, session) => {
      setToken(session?.access_token ?? null);
      setUser(session?.user ? toUser(session.user) : null);
      setLoading(false);
    });

    return () => subscription.subscription.unsubscribe();
  }, []);

  const login = useCallback(async (username: string, password: string, remember = true) => {
    // The storage adapter reads this flag, so it must be set before the session is written.
    setRememberMe(remember);

    const { data, error } = await supabase.auth.signInWithPassword({
      email: username,
      password,
    });

    if (error) {
      throw new Error(error.message || 'Login failed.');
    }

    if (data.session) {
      setToken(data.session.access_token);
      setUser(toUser(data.user));
    }

    // Token left behind by older builds; the session adapter owns auth now.
    try {
      localStorage.removeItem('motorguard.token');
    } catch {
      // storage unavailable
    }
  }, []);

  const logout = useCallback(async () => {
    await supabase.auth.signOut();
    setToken(null);
    setUser(null);
    try {
      localStorage.removeItem('motorguard.token');
    } catch {
      // storage unavailable
    }
  }, []);

  const value = useMemo(() => ({ user, token, loading, login, logout }), [user, token, loading, login, logout]);
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
