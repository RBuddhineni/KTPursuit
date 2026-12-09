#!/usr/bin/env -S npx tsx
// Sync the alumni directory from Google Sheets.
//
//   npm run sync:directory                      # → Supabase (or data/directory.private.json in dev)
//   npm run sync:directory -- --dry-run         # read + normalize only; prints counts, writes nothing
//   npm run sync:directory -- --local           # force the local dev file
//   npm run sync:directory -- --allow-mass-removal   # if more than half the people would be removed
//
// Needs GOOGLE_SERVICE_ACCOUNT_JSON and ALUMNI_SPREADSHEET_ID (in .env.local).
import { flag, loadEnv, report } from "./lib/cli.mts";

loadEnv();
const { syncDirectoryFromSheets, syncRecruitingFromSheets } = await import("@/lib/directory/sync");

const target = flag("local") ? "local" : undefined;
const result = await syncDirectoryFromSheets({
  triggeredBy: "cli",
  target,
  dryRun: flag("dry-run"),
  allowMassRemoval: flag("allow-mass-removal"),
});
report(flag("dry-run") ? "Directory dry run (nothing written)" : "Directory sync", result);

if (!flag("dry-run")) {
  const rec = await syncRecruitingFromSheets({ triggeredBy: "cli", target });
  if (rec) report("Recruiting responses sync", rec);
}
