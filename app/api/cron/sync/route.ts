// GET → scheduled directory sync (vercel.json "crons").
// Vercel sends "Authorization: Bearer $CRON_SECRET" automatically when CRON_SECRET is set.
// Without CRON_SECRET configured this endpoint refuses to run.
import { timingSafeEqual } from "node:crypto";
import { config } from "@/lib/config";
import { syncDirectoryFromSheets, syncRecruitingFromSheets } from "@/lib/directory/sync";

export const maxDuration = 60;

function authorized(header: string | null, secret: string) {
  const expected = Buffer.from(`Bearer ${secret}`);
  const got = Buffer.from(header ?? "");
  return got.length === expected.length && timingSafeEqual(got, expected);
}

export async function GET(request: Request) {
  const secret = config.cronSecret();
  if (!secret) return Response.json({ error: "Scheduled sync is disabled (CRON_SECRET is not set)." }, { status: 503 });
  if (!authorized(request.headers.get("authorization"), secret)) {
    return Response.json({ error: "Unauthorized." }, { status: 401 });
  }
  const directory = await syncDirectoryFromSheets({ triggeredBy: "cron" });
  const recruiting = await syncRecruitingFromSheets({ triggeredBy: "cron" });
  const { snapshot: _omit, ...directoryResult } = directory as typeof directory & { snapshot?: unknown };
  void _omit;
  return Response.json({ directory: directoryResult, recruiting }, { status: directory.ok ? 200 : 502 });
}
