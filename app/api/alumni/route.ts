// POST { companies: string[] } → NetworkResponse (lib/directory/types.ts)
//
// Everyone gets aggregate counts per company (unique people; no names or contact details).
// Signed-in KTP members also get, for those companies only:
//   connections (permission-filtered), interview insights and recruiter contacts.
// There is deliberately no way to list the whole directory.
import { z } from "zod";
import { canSeeMemberData, getViewer, passcodeAllowed } from "@/lib/auth/access";
import { supabaseAuthConfigured } from "@/lib/config";
import { getDirectoryStore, keysFor } from "@/lib/directory/store";
import { EMPTY_STATS, type CompanyNetwork, type NetworkResponse } from "@/lib/directory/types";

const Body = z.object({ companies: z.array(z.string().min(1).max(120)).max(40) });

export async function POST(request: Request) {
  const parsed = Body.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "Invalid request." }, { status: 400 });

  const store = getDirectoryStore();
  try {
    const directory = await store.info();
    const viewer = await getViewer(store, directory);
    const { map, keys } = keysFor([...new Set(parsed.data.companies)]);
    const member = canSeeMemberData(viewer);

    const [stats, connections, insights, recruiters] = await Promise.all([
      store.stats(keys),
      member ? store.connections(keys) : null,
      member ? store.insights(keys) : null,
      member ? store.recruiters(keys) : null,
    ]);

    const companies: Record<string, CompanyNetwork> = {};
    for (const [name, key] of map) {
      const s = stats[key] ?? { ...EMPTY_STATS };
      const entry: CompanyNetwork = { key, stats: s };
      if (member) {
        entry.connections = connections?.[key] ?? [];
        entry.hiddenCount = Math.max(0, s.total - entry.connections.length);
        entry.insights = insights?.[key] ?? [];
        entry.recruiters = recruiters?.[key] ?? [];
      }
      companies[name] = entry;
    }

    const body: NetworkResponse = {
      access: viewer,
      auth: { supabase: supabaseAuthConfigured(), passcode: passcodeAllowed(directory) },
      directory,
      companies,
    };
    return Response.json(body, { headers: { "Cache-Control": "private, no-store" } });
  } catch (err) {
    console.error("alumni lookup failed", err);
    return Response.json({ error: "Couldn't load KTP network data right now." }, { status: 503 });
  }
}
