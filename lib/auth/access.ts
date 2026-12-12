/**
 * Who is looking, and what may they see?
 *
 *   none   → aggregate counts only (no names, no contact details)
 *   member → KTP Connections, Interview Insights, Recruiting Contacts
 *   admin  → member + directory sync / imports
 *
 * Production: sign in with Supabase Auth (email magic link). A verified email gets member
 * access only if it belongs to someone in the imported directory; ADMIN_EMAILS get admin.
 *
 * The old chapter passcode still works, but ONLY in local development or when the app is
 * showing the fake sample directory. It can never unlock real member data in production.
 *
 * DIRECTORY_ACCESS=open skips member sign-in entirely: every visitor gets member access (admins
 * still sign in for /admin). Only for deployments that only KTP members can reach.
 */
import { cookies } from "next/headers";
import { connection } from "next/server";
import { COOKIE, isUnlocked, passcodeConfigured } from "@/lib/alumni/auth";
import { config, isProduction, supabaseAuthConfigured } from "@/lib/config";
import type { DirectoryInfo } from "@/lib/directory/types";
import type { DirectoryStore } from "@/lib/directory/store";
import { getAuthClient } from "@/lib/supabase/server";

export type AccessLevel = "none" | "member" | "admin";
export type Viewer = {
  level: AccessLevel;
  method: "supabase" | "passcode" | "open" | null;
  email: string | null;
  /** Why access is "none", when someone did try to sign in. */
  reason: "not_in_directory" | "unverified_email" | "auth_error" | null;
};

/** Passcode access is for development and for the fake sample directory only. */
export function passcodeAllowed(directory: Pick<DirectoryInfo, "source">): boolean {
  if (!passcodeConfigured()) return false;
  return !isProduction() || directory.source === "sample";
}

export async function getViewer(store: DirectoryStore, directory: DirectoryInfo): Promise<Viewer> {
  // Access depends on the request (cookies), even when no auth cookie is read below:
  // never let Next prerender a response that went through this check.
  await connection();
  let fallback: Viewer = { level: "none", method: null, email: null, reason: null };

  if (supabaseAuthConfigured()) {
    try {
      const client = await getAuthClient();
      const { data } = (await client?.auth.getUser()) ?? { data: { user: null } };
      const user = data.user;
      if (user?.email) {
        const email = user.email.toLowerCase();
        if (!user.email_confirmed_at) {
          fallback = { level: "none", method: "supabase", email, reason: "unverified_email" };
        } else if (config.adminEmails().includes(email)) {
          return { level: "admin", method: "supabase", email, reason: null };
        } else if (await store.isMember(email)) {
          return { level: "member", method: "supabase", email, reason: null };
        } else {
          fallback = { level: "none", method: "supabase", email, reason: "not_in_directory" };
        }
      }
    } catch (err) {
      console.error("Auth check failed", err);
      fallback = { ...fallback, reason: "auth_error" };
    }
  }

  if (passcodeAllowed(directory) && isUnlocked((await cookies()).get(COOKIE)?.value)) {
    // In local development the passcode also opens the admin page, so imports can be tested.
    return { level: isProduction() ? "member" : "admin", method: "passcode", email: null, reason: null };
  }
  if (config.directoryAccess() === "open") {
    return { level: "member", method: "open", email: fallback.email, reason: null };
  }
  return fallback;
}

export const canSeeMemberData = (v: Viewer) => v.level === "member" || v.level === "admin";
