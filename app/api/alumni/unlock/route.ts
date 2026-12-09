// POST { passcode } → sets the development passcode cookie if correct.
// Refused in production unless the app is showing the fake sample directory: real member
// data requires signing in with a member email (Supabase Auth).
import { cookies } from "next/headers";
import { passcodeAllowed } from "@/lib/auth/access";
import { COOKIE, checkPasscode } from "@/lib/alumni/auth";
import { getDirectoryStore } from "@/lib/directory/store";

export async function POST(request: Request) {
  const directory = await getDirectoryStore().info().catch(() => ({ source: "unconfigured" as const }));
  if (!passcodeAllowed(directory)) {
    return Response.json({ error: "Passcode access is turned off. Sign in with your KTP email instead." }, { status: 403 });
  }
  const body = await request.json().catch(() => ({}));
  const value = checkPasscode(typeof body.passcode === "string" ? body.passcode : "");
  if (!value) {
    return Response.json({ error: "Incorrect chapter passcode." }, { status: 401 });
  }
  (await cookies()).set(COOKIE, value, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: 60 * 60 * 24 * 30, // 30 days
  });
  return Response.json({ ok: true });
}
