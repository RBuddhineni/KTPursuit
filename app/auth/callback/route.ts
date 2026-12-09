// Magic-link landing: exchanges the one-time code for a session cookie, then redirects.
import type { EmailOtpType } from "@supabase/supabase-js";
import { NextResponse } from "next/server";
import { getAuthClient } from "@/lib/supabase/server";

/** Only allow same-site relative redirects ("/results"), never "//evil.com" or absolute URLs. */
function safeNext(next: string | null) {
  return next && next.startsWith("/") && !next.startsWith("//") && !next.startsWith("/\\") ? next : "/results";
}

export async function GET(request: Request) {
  const url = new URL(request.url);
  const next = safeNext(url.searchParams.get("next"));
  const client = await getAuthClient();
  if (!client) return NextResponse.redirect(new URL("/login?error=not_configured", url.origin));

  const code = url.searchParams.get("code");
  const tokenHash = url.searchParams.get("token_hash");
  const type = url.searchParams.get("type") as EmailOtpType | null;
  const { error } = code
    ? await client.auth.exchangeCodeForSession(code)
    : tokenHash && type
      ? await client.auth.verifyOtp({ token_hash: tokenHash, type })
      : { error: new Error("missing code") };

  if (error) return NextResponse.redirect(new URL("/login?error=link_invalid", url.origin));
  return NextResponse.redirect(new URL(next, url.origin));
}
