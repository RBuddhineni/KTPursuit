// Shared helpers for the import scripts.
import fs from "node:fs";

/** Load .env.local / .env if present (Node 22's built-in loader; no dotenv dependency). */
export function loadEnv() {
  for (const f of [".env.local", ".env"]) {
    if (fs.existsSync(f)) process.loadEnvFile(f);
  }
}

export function flag(name: string) {
  return process.argv.includes(`--${name}`);
}

export function option(name: string): string[] {
  const out: string[] = [];
  process.argv.forEach((a, i) => {
    if (a === `--${name}` && process.argv[i + 1]) out.push(process.argv[i + 1]);
  });
  return out;
}

export function positional(): string[] {
  const args = process.argv.slice(2);
  const out: string[] = [];
  for (let i = 0; i < args.length; i++) {
    if (args[i].startsWith("--")) {
      if (["--tab"].includes(args[i])) i++;
      continue;
    }
    out.push(args[i]);
  }
  return out;
}

/** Print a summary without personal data: counts, warnings (which reference tabs/rows, not people). */
export function report(title: string, result: { ok: boolean; [k: string]: unknown }) {
  console.log(`\n${title}`);
  if (!result.ok) {
    console.error(`  FAILED: ${result.error}`);
    if (result.hint) console.error(`  How to fix: ${result.hint}`);
    process.exitCode = 1;
    return;
  }
  console.log(`  Target: ${result.target}${result.runId ? ` (import run ${result.runId})` : ""}`);
  console.log(`  Stats: ${JSON.stringify(result.stats)}`);
  const warnings = (result.warnings as string[]) ?? [];
  if (warnings.length) {
    console.log(`  Warnings (${warnings.length}):`);
    for (const w of warnings.slice(0, 25)) console.log(`   - ${w}`);
    if (warnings.length > 25) console.log(`   … and ${warnings.length - 25} more`);
  }
}
