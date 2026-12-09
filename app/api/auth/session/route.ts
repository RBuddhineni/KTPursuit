// GET → who is signed in and what they can see. No directory data.
import { connection } from "next/server";
import { getViewer, passcodeAllowed } from "@/lib/auth/access";
import { supabaseAuthConfigured } from "@/lib/config";
import { getDirectoryStore } from "@/lib/directory/store";

export async function GET() {
  await connection(); // per-request: never prerender
  const store = getDirectoryStore();
  try {
    const directory = await store.info();
    const access = await getViewer(store, directory);
    return Response.json(
      { access, auth: { supabase: supabaseAuthConfigured(), passcode: passcodeAllowed(directory) }, directory },
      { headers: { "Cache-Control": "private, no-store" } },
    );
  } catch (err) {
    console.error("session check failed", err);
    return Response.json({ error: "Couldn't check your sign-in status." }, { status: 503 });
  }
}
