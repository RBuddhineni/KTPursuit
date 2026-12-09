// GET (admin) → import history, review counts and configuration status (no secrets).
import { requireAdmin } from "@/lib/auth/admin";
import { config, sheetsConfigured, supabaseAdminConfigured, supabaseAuthConfigured } from "@/lib/config";
import { getDirectoryStore, readLocalDirectoryFile } from "@/lib/directory/store";
import { getServiceClient } from "@/lib/supabase/server";

export async function GET() {
  const guard = await requireAdmin();
  if ("response" in guard) return guard.response;

  const directory = await getDirectoryStore().info();
  const configuration = {
    supabase: supabaseAdminConfigured(),
    memberAuth: supabaseAuthConfigured(),
    googleSheets: sheetsConfigured(),
    spreadsheetTabs: config.alumniSheetTabs(),
    recruitingSheet: !!config.recruitingSpreadsheetId(),
    cron: !!config.cronSecret(),
    liveJobs: !!config.jobApiKey(),
    admins: config.adminEmails().length,
  };

  let overview: Record<string, unknown> = {};
  const client = getServiceClient();
  if (client) {
    const { data, error } = await client.rpc("admin_overview");
    if (error) return Response.json({ error: `Couldn't load the admin overview: ${error.message}` }, { status: 503 });
    overview = data as Record<string, unknown>;
  } else {
    const local = readLocalDirectoryFile();
    const members = local?.directory?.members ?? [];
    overview = {
      runs: [],
      members: members.length,
      membersNeedingReview: members.filter((m) => m.needsReview).length,
      experiencesNeedingReview: members.flatMap((m) => m.experiences).filter((e) => e.needsReview).length,
      recruitingExperiences: (local?.recruiting ?? []).reduce((n, r) => n + r.experiences.length, 0),
      note: local ? "Local development file (data/directory.private.json)." : "Showing the fake sample directory.",
    };
  }
  return Response.json({ directory, configuration, overview }, { headers: { "Cache-Control": "private, no-store" } });
}
