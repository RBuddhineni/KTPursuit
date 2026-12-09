/**
 * Import pipeline:  Google Sheets / CSV / PDF  →  normalize  →  Supabase (or a local dev file).
 * Used by the admin "Sync now" button, the scheduled cron route and the CLI scripts.
 * Every attempt is logged in import_runs, including failures (with the reason).
 */
import fs from "node:fs";
import { config, isProduction, sheetsConfigured, supabaseAdminConfigured } from "@/lib/config";
import { normalizeRecruitingRows } from "@/lib/recruiting/parse";
import { getServiceClient } from "@/lib/supabase/server";
import { normalizeDirectory, type SheetTab } from "./normalize";
import { SheetsError, fetchSheetTabs } from "./sheets";
import { LOCAL_DIRECTORY_FILE, readLocalDirectoryFile, type LocalDirectoryFile } from "./store";
import type { DirectorySnapshot, RecruitingImport } from "./types";

export type Target = "supabase" | "local";

export type SyncResult =
  | { ok: true; target: Target; runId: string | null; stats: Record<string, unknown>; warnings: string[] }
  | { ok: false; error: string; hint?: string; code?: string };

/** Where imports go: Supabase when configured, else (development only) the local private file. */
export function defaultTarget(): Target | null {
  if (supabaseAdminConfigured()) return "supabase";
  if (!isProduction()) return "local";
  return null;
}

async function logFailure(kind: "directory" | "recruiting", source: string, sourceRef: string | null, triggeredBy: string, error: string) {
  const client = getServiceClient();
  if (!client) return;
  await client.from("import_runs").insert({
    kind, source, source_ref: sourceRef, triggered_by: triggeredBy, status: "failed",
    finished_at: new Date().toISOString(), error: error.slice(0, 2000),
  });
}

function writeLocal(patch: (file: LocalDirectoryFile) => LocalDirectoryFile) {
  if (isProduction()) throw new Error("Local directory files are for development only.");
  const current = readLocalDirectoryFile() ?? { directory: null, recruiting: [] };
  fs.writeFileSync(LOCAL_DIRECTORY_FILE, JSON.stringify(patch(current), null, 1) + "\n");
}

export async function writeDirectorySnapshot(
  snapshot: DirectorySnapshot,
  opts: { target: Target; triggeredBy: string; allowMassRemoval?: boolean },
): Promise<SyncResult> {
  if (snapshot.members.length === 0) {
    return { ok: false, error: "The import found no people, so nothing was changed. Check the tab names and header row." };
  }
  if (opts.target === "local") {
    writeLocal((f) => ({ ...f, directory: snapshot }));
    return { ok: true, target: "local", runId: null, stats: snapshot.stats, warnings: snapshot.warnings };
  }
  const client = getServiceClient();
  if (!client) return { ok: false, error: "Supabase is not configured (NEXT_PUBLIC_SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY)." };
  const { data, error } = await client.rpc("apply_directory_snapshot", {
    p_payload: snapshot,
    p_triggered_by: opts.triggeredBy,
    p_allow_mass_removal: opts.allowMassRemoval ?? false,
  });
  if (error) {
    await logFailure("directory", snapshot.source.kind, snapshot.source.ref, opts.triggeredBy, error.message);
    return { ok: false, error: error.message };
  }
  const result = data as { runId: string } & Record<string, unknown>;
  return { ok: true, target: "supabase", runId: result.runId, stats: { ...snapshot.stats, ...result }, warnings: snapshot.warnings };
}

export async function writeRecruitingImport(imp: RecruitingImport, opts: { target: Target; triggeredBy: string }): Promise<SyncResult> {
  if (imp.experiences.length === 0) {
    return { ok: false, error: `No interview experiences found. ${imp.warnings.slice(0, 3).join(" ")}`.trim() };
  }
  if (opts.target === "local") {
    writeLocal((f) => ({ ...f, recruiting: [...(f.recruiting ?? []), imp] }));
    return { ok: true, target: "local", runId: null, stats: imp.stats, warnings: imp.warnings };
  }
  const client = getServiceClient();
  if (!client) return { ok: false, error: "Supabase is not configured." };
  const { data, error } = await client.rpc("apply_recruiting_import", { p_payload: imp, p_triggered_by: opts.triggeredBy });
  if (error) {
    await logFailure("recruiting", imp.sourceFormat, imp.sourceRef, opts.triggeredBy, error.message);
    return { ok: false, error: error.message };
  }
  const result = data as { runId: string } & Record<string, unknown>;
  return { ok: true, target: "supabase", runId: result.runId, stats: { ...imp.stats, ...result }, warnings: imp.warnings };
}

/** Read the directory tabs from Google Sheets and apply them. */
export async function syncDirectoryFromSheets(opts: {
  triggeredBy: string;
  target?: Target;
  allowMassRemoval?: boolean;
  dryRun?: boolean;
  fetchImpl?: typeof fetch;
}): Promise<SyncResult & { snapshot?: DirectorySnapshot }> {
  const spreadsheetId = config.alumniSpreadsheetId();
  const target = opts.target ?? defaultTarget();
  if (!sheetsConfigured() || !spreadsheetId) {
    return { ok: false, code: "missing_credentials", error: "Google Sheets isn't configured: set GOOGLE_SERVICE_ACCOUNT_JSON and ALUMNI_SPREADSHEET_ID." };
  }
  if (!target && !opts.dryRun) return { ok: false, error: "No place to store the directory: configure Supabase." };

  let tabs: SheetTab[];
  let readWarnings: string[];
  try {
    const res = await fetchSheetTabs({
      spreadsheetId,
      tabs: config.alumniSheetTabs(),
      credentialsJson: config.googleServiceAccountJson(),
      fetchImpl: opts.fetchImpl,
    });
    tabs = res.tabs;
    readWarnings = res.warnings;
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    if (target === "supabase") await logFailure("directory", "google_sheets", spreadsheetId, opts.triggeredBy, message);
    if (err instanceof SheetsError) return { ok: false, code: err.code, error: err.message, hint: err.hint };
    return { ok: false, error: message };
  }

  const snapshot = normalizeDirectory(tabs, { sourceKind: "google_sheets", sourceRef: spreadsheetId });
  snapshot.warnings.unshift(...readWarnings);
  if (opts.dryRun || !target) {
    return { ok: true, target: target ?? "local", runId: null, stats: snapshot.stats, warnings: snapshot.warnings, snapshot };
  }
  return writeDirectorySnapshot(snapshot, { target, triggeredBy: opts.triggeredBy, allowMassRemoval: opts.allowMassRemoval });
}

/** Optional: sync the recruiting form's response sheet the same way. */
export async function syncRecruitingFromSheets(opts: { triggeredBy: string; target?: Target; fetchImpl?: typeof fetch }): Promise<SyncResult | null> {
  const spreadsheetId = config.recruitingSpreadsheetId();
  if (!spreadsheetId) return null;
  const target = opts.target ?? defaultTarget();
  if (!target) return { ok: false, error: "No place to store recruiting data: configure Supabase." };
  try {
    const { tabs } = await fetchSheetTabs({
      spreadsheetId,
      tabs: [config.recruitingSheetTab()],
      credentialsJson: config.googleServiceAccountJson(),
      fetchImpl: opts.fetchImpl,
    });
    const imp = normalizeRecruitingRows(tabs[0].values, { sourceFormat: "google_sheets", sourceRef: spreadsheetId });
    return writeRecruitingImport(imp, { target, triggeredBy: opts.triggeredBy });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    if (target === "supabase") await logFailure("recruiting", "google_sheets", spreadsheetId, opts.triggeredBy, message);
    return { ok: false, error: message, hint: err instanceof SheetsError ? err.hint : undefined };
  }
}
