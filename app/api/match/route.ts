// POST { profile, prefs } → { matches, mock, jobSource, directory }
import { z } from "zod";
import { isMockMode, judgeFit } from "@/lib/ai/client";
import { mockFit } from "@/lib/ai/mock";
import { getDirectoryStore, keysFor } from "@/lib/directory/store";
import { searchJobs } from "@/lib/jobs";
import { rankJobs } from "@/lib/matching";
import { Preferences, Profile } from "@/lib/schemas";

const Body = z.object({ profile: Profile, prefs: Preferences });

export async function POST(request: Request) {
  const parsed = Body.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "Invalid profile. Please go back and try again." }, { status: 400 });
  const { profile, prefs } = parsed.data;

  const { jobs, source } = await searchJobs(prefs);
  const store = getDirectoryStore();
  const directory = await store.info().catch(() => null);
  let networkAvailable = true;
  let usedMock = isMockMode();

  const matches = await rankJobs(
    profile,
    prefs,
    jobs,
    async (candidates) => {
      try {
        return await judgeFit(profile, prefs, candidates);
      } catch (err) {
        // If the AI call fails, still return results using the non-AI estimate.
        console.error("judgeFit failed, using fallback scores", err);
        usedMock = true;
        return mockFit(profile, candidates);
      }
    },
    async (companies) => {
      // Aggregate counts only (no personal data), from the real directory store.
      try {
        const { map, keys } = keysFor(companies);
        const stats = await store.stats(keys);
        return Object.fromEntries([...map].map(([name, key]) => [name, stats[key]?.total ?? 0]));
      } catch (err) {
        console.error("alumni counts unavailable; ranking without network strength", err);
        networkAvailable = false;
        return {};
      }
    },
  );

  return Response.json({
    matches,
    mock: usedMock,
    jobSource: source,
    directory: directory ? { ...directory, available: networkAvailable } : null,
  });
}
