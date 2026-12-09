// POST (admin) multipart { file: .csv | .pdf } → import recruiting-form responses.
// Add ?dryRun=1 to validate without saving.
import { actorLabel, requireAdmin } from "@/lib/auth/admin";
import { defaultTarget, writeRecruitingImport } from "@/lib/directory/sync";
import { parseRecruitingFile } from "@/lib/recruiting/import";

export const maxDuration = 60;

export async function POST(request: Request) {
  const guard = await requireAdmin();
  if ("response" in guard) return guard.response;

  const form = await request.formData().catch(() => null);
  const file = form?.get("file");
  if (!(file instanceof File)) return Response.json({ error: "Choose a .csv or .pdf file to import." }, { status: 400 });

  let imp;
  try {
    imp = await parseRecruitingFile(file.name, new Uint8Array(await file.arrayBuffer()));
  } catch (err) {
    return Response.json({ error: err instanceof Error ? err.message : "Couldn't read that file." }, { status: 400 });
  }
  const summary = { stats: imp.stats, warnings: imp.warnings.slice(0, 50), companies: new Set(imp.experiences.map((e) => e.companyKey)).size };
  if (new URL(request.url).searchParams.get("dryRun")) return Response.json({ ok: true, dryRun: true, ...summary });

  const target = defaultTarget();
  if (!target) return Response.json({ error: "No database configured." }, { status: 503 });
  const result = await writeRecruitingImport(imp, { target, triggeredBy: actorLabel(guard.viewer) });
  return Response.json({ ...result, ...summary }, { status: result.ok ? 200 : 502 });
}
