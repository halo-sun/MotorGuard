import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { supabase } from '../lib/supabase';
import type { User } from '../types';

interface AuthContextValue {
  user: User | null;
  token: string | null;
  loading: boolean;
  login: (username: string, password: string) => Promise<void>;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [token, setToken] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    // Try to get the current session from Supabase
    // In a real app, Supabase manages the session via cookies/ localStorage
    // Here we check localStorage for a persisted token
    const existingToken = localStorage.getItem('motorguard.token');

    if (!existingToken) {
      setLoading(false);
      return;
    }

    // Set the token for use throughout the app
    setToken(existingToken);

    // Try to get user info
    supabase.auth.getUser().then(({ data: { user } }) => {
      if (user) {
        setUser({
          id: user.id,
          username: user.email ?? user.id,
          role: 'ADMIN', // role is determined by user metadata or separate flag
          createdAt: new Date().toISOString(),
        });
      }
      setLoading(false);
    });
  }, []);

  const login = useCallback(async (username: string, password: string) => {
    const { data, error } = await supabase.auth.signInWithPassword({
      email: username,
      password,
    });

    if (error) {
      throw new Error(error.message || 'Login failed.');
    }

    if (data?.session?.access_token) {
      setToken(data.session.access_token);
      setUser({
        id: data.user.id,
        username: data.user.email ?? data.user.id,
        role: 'ADMIN',
        createdAt: new Date().toISOString(),
      });
    }
  }, []);

  const logout = useCallback(async () => {
    await supabase.auth.signOut();
    setToken(null);
    setUser(null);
    localStorage.removeItem('motorguard.token');
  }, []);

  const value = useMemo(() => ({ user, token, loading, login, logout }), [user, token, loading, login, logout]);
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}