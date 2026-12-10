"use client";
// Member sign-in with an email magic link (Supabase Auth). Anyone can request a link, but only
// emails that appear in the KTP directory get member access after signing in.
import { useState } from "react";
import { ErrorBox } from "@/components/flow";
import { Button, Card } from "@/components/ui";
import { useMounted } from "@/lib/session";
import { getBrowserSupabase } from "@/lib/supabase/browser";

const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "";
const SUPABASE_ANON_KEY = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? "";

const ERRORS: Record<string, string> = {
  link_invalid: "That sign-in link is invalid or has expired. Request a new one below.",
  not_configured: "Member sign-in isn't configured on this deployment.",
};

function safeNext(raw: string | null) {
  return raw && raw.startsWith("/") && !raw.startsWith("//") ? raw : "/results";
}

export default function LoginPage() {
  const mounted = useMounted();
  if (!mounted) return null;
  const params = new URLSearchParams(window.location.search);
  return <LoginForm next={safeNext(params.get("next"))} initialError={ERRORS[params.get("error") ?? ""] ?? null} />;
}

function LoginForm({ next, initialError }: { next: string; initialError: string | null }) {
  const [email, setEmail] = useState("");
  const [state, setState] = useState<"idle" | "sending" | "sent">("idle");
  const [error, setError] = useState<string | null>(initialError);
  const configured = !!(SUPABASE_URL && SUPABASE_ANON_KEY);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!/^\S+@\S+\.\S+$/.test(email)) return setError("Enter a valid email address.");
    setError(null);
    setState("sending");
    const supabase = getBrowserSupabase(SUPABASE_URL, SUPABASE_ANON_KEY);
    const redirect = new URL("/auth/callback", window.location.origin);
    redirect.searchParams.set("next", next);
    const { error: err } = await supabase.auth.signInWithOtp({ email: email.trim(), options: { emailRedirectTo: redirect.toString() } });
    if (err) {
      setState("idle");
      setError(err.status === 429 ? "Too many requests. Please wait a minute and try again." : "Couldn't send the sign-in link. Please try again.");
      return;
    }
    setState("sent");
  }

  return (
    <div className="mx-auto max-w-md px-4 py-16">
      <h1 className="text-3xl font-bold text-navy">Member sign-in</h1>
      <p className="mt-2 text-muted">
        Use the email address listed for you in the KTP directory. We&apos;ll email you a one-time sign-in link.
      </p>
      <Card className="mt-6">
        {!configured ? (
          <p className="text-sm text-muted">
            Member sign-in isn&apos;t configured on this deployment yet. (Admins: set NEXT_PUBLIC_SUPABASE_URL and
            NEXT_PUBLIC_SUPABASE_ANON_KEY for this project&apos;s Production environment, then redeploy.)
          </p>
        ) : state === "sent" ? (
          <div role="status">
            <p className="font-semibold text-navy">Check your email</p>
            <p className="mt-1 text-sm text-muted">
              If {email} can sign in, a link is on its way. It expires soon, so open it on this device.
            </p>
          </div>
        ) : (
          <form onSubmit={submit} className="space-y-4">
            <div>
              <label htmlFor="email" className="mb-1 block text-sm font-semibold text-ink">Email</label>
              <input
                id="email" type="email" autoComplete="email" required value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="w-full rounded-xl border border-line bg-white px-3 py-2 text-sm"
              />
            </div>
            <ErrorBox message={error} />
            <Button type="submit" className="w-full" disabled={state === "sending"}>
              {state === "sending" ? "Sending…" : "Email me a sign-in link"}
            </Button>
          </form>
        )}
      </Card>
      <p className="mt-4 text-xs text-muted">
        Signing in only lets you view the directory information members agreed to share. Your resume is never stored.
      </p>
    </div>
  );
}
