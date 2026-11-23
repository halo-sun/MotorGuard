// Supabase client for MotorGuard full replacement (Path C)
// This uses the official @supabase/supabase-js createClient.
// Environment variables VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY
// must be set in Vercel (Dashboard → Settings → Environment Variables)
// or defined in a local .env file at the project root.

import { createClient, type SupabaseClient } from '@supabase/supabase-js';

// Read from Vite env — these are inlined at build time.
export const supabaseUrl = import.meta.env.VITE_SUPABASE_URL || 'https://ljvwijsvutoizclneygn.supabase.co';
export const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY || 'sb_publishable_skHIWSNcEMikSjv8SMuf0w_VQULv2dT';

// Export a typed Supabase client instance.
// In production, this replaces any custom REST wrapper.
export const supabase: SupabaseClient = createClient(supabaseUrl, supabaseAnonKey, {
// db: { schema: 'public' }, // default is public schema
});

// Re-export typed helpers for convenience in api.ts and pages:
export type { SupabaseClient };