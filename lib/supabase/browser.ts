"use client";
// Browser Supabase client, used only for the magic-link sign-in. It uses the public anon key,
// which can't read any directory table (RLS denies it).
import { createBrowserClient } from "@supabase/ssr";

export function getBrowserSupabase(url: string, anonKey: string) {
  return createBrowserClient(url, anonKey);
}
