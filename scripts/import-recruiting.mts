#!/usr/bin/env -S npx tsx
// Import Recruiting Process Information Intake Form responses.
//
//   npm run import:recruiting -- responses.csv            # preferred: File → Download → CSV
//   npm run import:recruiting -- responses.pdf            # best effort: PDF printouts clip long answers
//   npm run import:recruiting -- responses.csv --dry-run  # parse and validate only
//   npm run import:recruiting -- responses.csv --local    # write data/directory.private.json (dev)
//
// The source files contain names and recruiter emails: keep them out of the repo.
import fs from "node:fs";
import path from "node:path";
import { flag, loadEnv, positional, report } from "./lib/cli.mts";

loadEnv();
const { parseRecruitingFile } = await import("@/lib/recruiting/import");
const { defaultTarget, writeRecruitingImport } = await import("@/lib/directory/sync");

const [file] = positional();
if (!file) {
  console.error("Usage: npm run import:recruiting -- <responses.csv|responses.pdf> [--dry-run] [--local]");
  process.exit(1);
}
const imp = await parseRecruitingFile(path.basename(file), new Uint8Array(fs.readFileSync(file)));
if (flag("dry-run")) {
  const companies = new Set(imp.experiences.map((e) => e.companyKey)).size;
  report("Recruiting import dry run (nothing written)", { ok: true, target: "none", stats: { ...imp.stats, companies }, warnings: imp.warnings });
} else {
  const target = flag("local") ? "local" : defaultTarget();
  if (!target) {
    console.error("No target: configure Supabase or pass --local (development only).");
    process.exit(1);
  }
  report("Recruiting import", await writeRecruitingImport(imp, { target, triggeredBy: "cli" }));
}
