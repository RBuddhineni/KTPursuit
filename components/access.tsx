"use client";
// Sign-in state UI: header account link, the results-page access panel and the dev passcode form.
import Link from "next/link";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui";
import type { AccessInfo, DirectoryInfo } from "@/lib/directory/types";

type Session = { access: AccessInfo; auth: { supabase: boolean; passcode: boolean }; directory: DirectoryInfo };

async function signOut() {
  await fetch("/api/auth/signout", { method: "POST" });
  window.location.reload();
}

export function AccountMenu() {
  const [session, setSession] = useState<Session | null>(null);
  useEffect(() => {
    let alive = true;
    fetch("/api/auth/session")
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => alive && setSession(d))
      .catch(() => undefined);
    return () => { alive = false; };
  }, []);
  if (!session) return null;
  const { access, auth } = session;
  if (access.level === "none") {
    return auth.supabase ? <Link href="/login" className="hover:text-navy">Sign in</Link> : null;
  }
  // Open access: nobody needs to sign in, so show nothing (admins use /login directly).
  if (access.method === "open") return null;
  return (
    <span className="flex items-center gap-4">
      {access.level === "admin" && <Link href="/admin" className="hover:text-navy">Admin</Link>}
      <button type="button" onClick={signOut} className="hover:text-navy">Sign out</button>
    </span>
  );
}

export function UnlockForm({ onUnlocked }: { onUnlocked: () => void }) {
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  return (
    <form
      className="mt-3 flex flex-col gap-2 sm:flex-row"
      onSubmit={async (e) => {
        e.preventDefault();
        const res = await fetch("/api/alumni/unlock", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ passcode: code }),
        });
        if (res.ok) onUnlocked();
        else setError((await res.json().catch(() => ({}))).error ?? "Couldn't unlock.");
      }}
    >
      <label htmlFor="passcode" className="sr-only">Chapter passcode</label>
      <input
        id="passcode" type="password" placeholder="Chapter passcode (dev/demo)" value={code}
        onChange={(e) => setCode(e.target.value)}
        className="rounded-xl border border-line bg-white px-3 py-2 text-sm text-ink"
      />
      <Button type="submit" variant="secondary" className="py-2">Unlock demo</Button>
      {error && <p role="alert" className="self-center text-sm text-red-200">{error}</p>}
    </form>
  );
}

/** Shown inside the navy network panel on /results. */
export function AccessPanel({ session, onChanged }: { session: Session; onChanged: () => void }) {
  const { access, auth } = session;
  if (access.method === "open") {
    return <p className="mt-3 text-sm text-white/80">Names and permitted contact details are shown below.</p>;
  }
  if (access.level !== "none") {
    return (
      <p className="mt-3 text-sm text-white/80">
        {access.method === "passcode" ? "Unlocked with the development passcode." : `Signed in as ${access.email}.`}{" "}
        Names and permitted contact details are shown below.{" "}
        <button type="button" onClick={signOut} className="font-medium text-white underline">Sign out</button>
      </p>
    );
  }
  return (
    <div className="mt-3 text-sm text-white/80">
      {access.reason === "not_in_directory" && (
        <p role="alert" className="mb-2 rounded-lg bg-white/10 px-3 py-2 text-white">
          You&apos;re signed in as {access.email}, but that email isn&apos;t in the KTP directory. Ask a chapter admin to add it to the directory sheet, or sign in with the email listed there.
        </p>
      )}
      {access.reason === "unverified_email" && (
        <p role="alert" className="mb-2 rounded-lg bg-white/10 px-3 py-2 text-white">Please confirm your email address first (check your inbox).</p>
      )}
      <p>Names, interview insights and recruiter contacts are for KTP members only.</p>
      {auth.supabase && (
        <Link
          href="/login?next=/results"
          className="mt-3 inline-flex items-center justify-center rounded-xl bg-white px-4 py-2 text-sm font-semibold text-navy hover:bg-tint"
        >
          Sign in with your KTP email
        </Link>
      )}
      {auth.passcode && <UnlockForm onUnlocked={onChanged} />}
      {!auth.supabase && !auth.passcode && (
        <p className="mt-2 text-white/70">Member sign-in isn&apos;t configured on this deployment yet.</p>
      )}
    </div>
  );
}
