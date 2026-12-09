// POST → sign out of Supabase and clear the development passcode cookie.
import { cookies } from "next/headers";
import { COOKIE } from "@/lib/alumni/auth";
import { getAuthClient } from "@/lib/supabase/server";

export async function POST() {
  const client = await getAuthClient();
  await client?.auth.signOut().catch(() => undefined);
  (await cookies()).delete(COOKIE);
  return Response.json({ ok: true });
}
