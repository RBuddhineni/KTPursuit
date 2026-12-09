#!/usr/bin/env -S npx tsx
// Import the directory from CSV exports of its tabs (fallback when the Sheets API isn't set up).
// In Google Sheets: open a tab → File → Download → Comma-separated values. Then:
//
//   npm run import:alumni -- --tab "Alumni + Actives" actives.csv --tab "Alumni (pre-2022)" pre2022.csv
//   npm run import:alumni -- ... --dry-run     # parse only, print counts
//   npm run import:alumni -- ... --local       # write data/directory.private.json (gitignored)
//
// The CSV files contain private data: keep them out of the repo (*.csv is gitignored) and
// delete them after importing.
import fs from "node:fs";
import { flag, loadEnv, report } from "./lib/cli.mts";

loadEnv();
const { parseCsv } = await import("@/lib/csv");
const { normalizeDirectory } = await import("@/lib/directory/normalize");
const { defaultTarget, writeDirectorySnapshot } = await import("@/lib/directory/sync");

const args = process.argv.slice(2);
const tabs: { title: string; values: string[][] }[] = [];
for (let i = 0; i < args.length; i++) {
  if (args[i] === "--tab" && args[i + 1] && args[i + 2]) {
    tabs.push({ title: args[i + 1], values: parseCsv(fs.readFileSync(args[i + 2], "utf8")) });
    i += 2;
  } else if (!args[i].startsWith("--")) {
    // A bare file: assume it's the main tab.
    tabs.push({ title: "Alumni + Actives", values: parseCsv(fs.readFileSync(args[i], "utf8")) });
  }
}
if (!tabs.length) {
  console.error('Usage: npm run import:alumni -- --tab "Alumni + Actives" file.csv [--tab "Alumni (pre-2022)" file2.csv] [--dry-run] [--local]');
  process.exit(1);
}

const snapshot = normalizeDirectory(tabs, { sourceKind: "csv", sourceRef: tabs.map((t) => t.title).join(", ") });
if (flag("dry-run")) {
  report("Directory CSV dry run (nothing written)", { ok: true, target: "none", stats: snapshot.stats, warnings: snapshot.warnings });
} else {
  const target = flag("local") ? "local" : defaultTarget();
  if (!target) {
    console.error("No target: configure Supabase or pass --local (development only).");
    process.exit(1);
  }
  report("Directory CSV import", await writeDirectorySnapshot(snapshot, { target, triggeredBy: "cli", allowMassRemoval: flag("allow-mass-removal") }));
}
