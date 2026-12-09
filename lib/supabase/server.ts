// Supabase clients for the SERVER only. Never import this file from a client component:
// the service-role key bypasses Row Level Security.
import { createServerClient } from "@supabase/ssr";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { config } from "@/lib/config";

let service: SupabaseClient | null = null;

/** Service-role client for directory reads/writes after the caller has been authorized. */
export function getServiceClient(): SupabaseClient | null {
  const url = config.supabaseUrl();
  const key = config.supabaseServiceRoleKey();
  if (!url || !key) return null;
  service ??= createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
  return service;
}

/**
 * Client bound to the visitor's auth cookies (anon key). Used only to find out who is signed
 * in; it can't read any table because RLS denies the anon/authenticated roles.
 */
export async function getAuthClient(): Promise<SupabaseClient | null> {
  const url = config.supabaseUrl();
  const anon = config.supabaseAnonKey();
  if (!url || !anon) return null;
  const { cookies } = await import("next/headers");
  const store = await cookies();
  return createServerClient(url, anon, {
    cookies: {
      getAll: () => store.getAll(),
      setAll: (list) => {
        try {
          for (const { name, value, options } of list) store.set(name, value, options);
        } catch {
          /* called from a context that can't set cookies; the session refreshes next request */
        }
      },
    },
  });
}
