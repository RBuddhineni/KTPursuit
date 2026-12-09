// POST (admin) { allowMassRemoval?: boolean } → sync the directory (and the recruiting
// response sheet, if configured) from Google Sheets right now.
import { actorLabel, requireAdmin } from "@/lib/auth/admin";
import { syncDirectoryFromSheets, syncRecruitingFromSheets } from "@/lib/directory/sync";

export const maxDuration = 60;

export async function POST(request: Request) {
  const guard = await requireAdmin();
  if ("response" in guard) return guard.response;
  const body = await request.json().catch(() => ({}));
  const triggeredBy = actorLabel(guard.viewer);

  const directory = await syncDirectoryFromSheets({ triggeredBy, allowMassRemoval: body?.allowMassRemoval === true });
  const recruiting = await syncRecruitingFromSheets({ triggeredBy });
  // Never return the snapshot itself (it contains personal data); counts and warnings only.
  const { snapshot: _omit, ...directoryResult } = directory as typeof directory & { snapshot?: unknown };
  void _omit;
  return Response.json({ directory: directoryResult, recruiting }, { status: directory.ok ? 200 : 502 });
}
