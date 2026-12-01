// Supabase client for MotorGuard full replacement (Path C)
// This uses the official @supabase/supabase-js createClient.
// Environment variables VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY
// must be set in Vercel (Dashboard → Settings → Environment Variables)
// or defined in a local .env file at the project root.

import { createClient, type SupabaseClient } from '@supabase/supabase-js';

// Read from Vite env — these are inlined at build time.
export const supabaseUrl = import.meta.env.VITE_SUPABASE_URL || 'https://ljvwijsvutoizclneygn.supabase.co';
export const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY || 'sb_publishable_skHIWSNcEMikSjv8SMuf0w_VQULv2dT';

// ============================================================================
// "Remember me" — where the auth session is kept
// ============================================================================

const REMEMBER_KEY = 'motorguard.remember';

/** Defaults to true so sessions created before this option existed keep working. */
export function getRememberMe(): boolean {
  try {
    const stored = localStorage.getItem(REMEMBER_KEY);
    return stored === null ? true : stored === 'true';
  } catch {
    return true;
  }
}

export function setRememberMe(remember: boolean): void {
  try {
    localStorage.setItem(REMEMBER_KEY, String(remember));
  } catch {
    // Storage unavailable (private mode): the session stays in memory.
  }
}

// Sessions are kept in localStorage when "remember me" is on, and only in memory
// otherwise, so an unchecked sign-in does not survive a reload or a new tab.
let memoryStore: Record<string, string> = {};

const authStorage = {
  getItem(key: string): string | null {
    if (getRememberMe()) {
      try {
        const value = localStorage.getItem(key);
        if (value !== null) return value;
      } catch {
        // fall through to the in-memory copy
      }
    }
    return memoryStore[key] ?? null;
  },
  setItem(key: string, value: string): void {
    if (getRememberMe()) {
      try {
        localStorage.setItem(key, value);
        delete memoryStore[key];
        return;
      } catch {
        // fall through to the in-memory copy
      }
    }
    memoryStore[key] = value;
    try {
      localStorage.removeItem(key);
    } catch {
      // nothing else to clean up
    }
  },
  removeItem(key: string): void {
    delete memoryStore[key];
    try {
      localStorage.removeItem(key);
    } catch {
      // nothing else to clean up
    }
  },
};

// Export a typed Supabase client instance.
// In production, this replaces any custom REST wrapper.
export const supabase: SupabaseClient = createClient(supabaseUrl, supabaseAnonKey, {
  auth: {
    storage: authStorage,
    persistSession: true,
    autoRefreshToken: true,
  },
  // db: { schema: 'public' }, // default is public schema
});

// Re-export typed helpers for convenience in api.ts and pages:
export type { SupabaseClient };
