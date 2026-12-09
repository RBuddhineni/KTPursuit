"use client";
// Admin dashboard: configuration status, import history, "Sync now", recruiting imports.
// All data comes from admin-only API routes; this page shows nothing to non-admins.
import { useCallback, useEffect, useState } from "react";
import { ErrorBox } from "@/components/flow";
import { Button, Card, LinkButton } from "@/components/ui";

type Run = {
  id: string; kind: string; source: string; status: string; triggered_by: string | null;
  started_at: string; finished_at: string | null; stats: Record<string, unknown>; error: string | null;
  warning_count?: number; warnings?: string[];
};
type Overview = {
  directory: { source: string; syncedAt: string | null; demo: boolean };
  configuration: Record<string, boolean | number | string[]>;
  overview: { runs?: Run[]; note?: string } & Record<string, unknown>;
};

const fmt = (iso: string | null) => (iso ? new Date(iso).toLocaleString() : "—");

export default function AdminPage() {
  const [data, setData] = useState<Overview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [denied, setDenied] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [result, setResult] = useState<string | null>(null);

  const load = useCallback(async () => {
    const res = await fetch("/api/admin/overview");
    if (res.status === 401 || res.status === 403) return setDenied(true);
    const body = await res.json().catch(() => ({}));
    if (!res.ok) return setError(body.error ?? "Couldn't load the admin overview.");
    setData(body);
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
  }, [load]);

  async function sync(allowMassRemoval = false) {
    setBusy("sync");
    setResult(null);
    setError(null);
    const res = await fetch("/api/admin/sync", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ allowMassRemoval }),
    });
    const body = await res.json().catch(() => ({}));
    setBusy(null);
    const d = body.directory;
    if (!d?.ok) setError(`${d?.error ?? body.error ?? "Sync failed."}${d?.hint ? ` How to fix: ${d.hint}` : ""}`);
    else setResult(`Directory synced: ${JSON.stringify(d.stats)}${d.warnings?.length ? ` · ${d.warnings.length} warnings` : ""}`);
    load();
  }

  async function importFile(file: File, dryRun: boolean) {
    setBusy("import");
    setResult(null);
    setError(null);
    const form = new FormData();
    form.append("file", file);
    const res = await fetch(`/api/admin/recruiting${dryRun ? "?dryRun=1" : ""}`, { method: "POST", body: form });
    const body = await res.json().catch(() => ({}));
    setBusy(null);
    if (!res.ok || body.ok === false) setError(body.error ?? "Import failed.");
    else setResult(`${dryRun ? "Checked (not saved)" : "Imported"}: ${body.stats.experiences} experiences, ${body.stats.recruiters} recruiter contacts, ${body.companies} companies, ${body.stats.needingReview} flagged for review.${body.warnings?.length ? ` Notes: ${body.warnings.slice(0, 3).join(" ")}` : ""}`);
    load();
  }

  if (denied) {
    return (
      <div className="mx-auto max-w-md px-4 py-20 text-center">
        <p className="text-muted">This page is for chapter admins. Sign in with an admin email.</p>
        <LinkButton href="/login?next=/admin" className="mt-4">Sign in</LinkButton>
      </div>
    );
  }

  const cfg = data?.configuration ?? {};
  const ov = data?.overview;
  return (
    <div className="mx-auto max-w-4xl px-4 py-12 sm:px-6">
      <h1 className="text-3xl font-bold text-navy">Directory admin</h1>
      <p className="mt-2 text-muted">Sync the alumni directory from Google Sheets and import recruiting experiences.</p>
      <div className="mt-4 space-y-2">
        <ErrorBox message={error} />
        {result && <p role="status" className="rounded-xl border border-success/30 bg-green-50 px-4 py-2 text-sm text-success">{result}</p>}
      </div>

      {!data && !error && <p className="mt-6 text-muted">Loading…</p>}
      {data && (
        <>
          <Card className="mt-6">
            <h2 className="font-semibold text-ink">Status</h2>
            <dl className="mt-3 grid gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
              <dt className="text-muted">Directory source</dt><dd>{data.directory.source}{data.directory.demo ? " (fake sample data)" : ""}</dd>
              <dt className="text-muted">Last successful sync</dt><dd>{fmt(data.directory.syncedAt)}</dd>
              <dt className="text-muted">Members in directory</dt><dd>{String(ov?.members ?? "—")}</dd>
              <dt className="text-muted">Needing review</dt><dd>{String(ov?.membersNeedingReview ?? 0)} people · {String(ov?.experiencesNeedingReview ?? 0)} entries</dd>
              <dt className="text-muted">Interview experiences</dt><dd>{String(ov?.recruitingExperiences ?? 0)}</dd>
              {(["supabase", "memberAuth", "googleSheets", "recruitingSheet", "cron", "liveJobs"] as const).map((k) => (
                <div key={k} className="contents">
                  <dt className="text-muted">{({ supabase: "Database", memberAuth: "Member sign-in", googleSheets: "Google Sheets", recruitingSheet: "Recruiting sheet sync", cron: "Scheduled sync", liveJobs: "Live job listings" })[k]}</dt>
                  <dd>{cfg[k] ? "Configured" : "Not configured"}</dd>
                </div>
              ))}
            </dl>
            {ov?.note && <p className="mt-3 text-xs text-muted">{ov.note}</p>}
          </Card>

          <Card className="mt-6">
            <h2 className="font-semibold text-ink">Sync from Google Sheets</h2>
            <p className="mt-1 text-sm text-muted">
              Reads the tabs {Array.isArray(cfg.spreadsheetTabs) ? cfg.spreadsheetTabs.join(" and ") : ""} with read-only access. People removed from the sheet are hidden, not deleted.
            </p>
            <div className="mt-3 flex flex-wrap gap-2">
              <Button onClick={() => sync(false)} disabled={busy !== null || !cfg.googleSheets}>
                {busy === "sync" ? "Syncing…" : "Sync now"}
              </Button>
              {error?.startsWith("Refusing to sync") && (
                <Button variant="secondary" onClick={() => sync(true)} disabled={busy !== null}>I checked the sheet: sync anyway</Button>
              )}
            </div>
          </Card>

          <Card className="mt-6">
            <h2 className="font-semibold text-ink">Import recruiting experiences</h2>
            <p className="mt-1 text-sm text-muted">
              Upload the form&apos;s response sheet as CSV (File → Download → CSV). PDF printouts work but cut off long answers. Use “Check only” to preview counts without saving.
            </p>
            <RecruitingUpload busy={busy !== null} onImport={importFile} />
          </Card>

          <Card className="mt-6">
            <h2 className="font-semibold text-ink">Recent imports</h2>
            {!ov?.runs?.length ? (
              <p className="mt-2 text-sm text-muted">No imports logged yet.</p>
            ) : (
              <div className="mt-3 overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead className="text-xs text-muted">
                    <tr><th className="py-1 pr-3">Started</th><th className="pr-3">Kind</th><th className="pr-3">Source</th><th className="pr-3">By</th><th className="pr-3">Status</th><th>Details</th></tr>
                  </thead>
                  <tbody>
                    {ov.runs.map((r) => (
                      <tr key={r.id} className="border-t border-line align-top">
                        <td className="py-2 pr-3 whitespace-nowrap">{fmt(r.started_at)}</td>
                        <td className="pr-3">{r.kind}</td>
                        <td className="pr-3">{r.source}</td>
                        <td className="pr-3">{r.triggered_by ?? "—"}</td>
                        <td className={`pr-3 font-medium ${r.status === "failed" ? "text-red-700" : r.status === "succeeded" ? "text-success" : ""}`}>{r.status}</td>
                        <td className="text-xs text-muted">
                          {r.error ?? Object.entries(r.stats ?? {}).filter(([, v]) => typeof v === "number").map(([k, v]) => `${k}: ${v}`).join(", ")}
                          {!!r.warning_count && <details><summary className="cursor-pointer">{r.warning_count} warnings</summary><ul className="list-disc pl-4">{r.warnings?.slice(0, 30).map((w, i) => <li key={i}>{w}</li>)}</ul></details>}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
        </>
      )}
    </div>
  );
}

function RecruitingUpload({ busy, onImport }: { busy: boolean; onImport: (f: File, dryRun: boolean) => void }) {
  const [file, setFile] = useState<File | null>(null);
  return (
    <div className="mt-3 flex flex-col gap-2 sm:flex-row sm:items-center">
      <label className="sr-only" htmlFor="rec-file">Recruiting responses file</label>
      <input id="rec-file" type="file" accept=".csv,.pdf" onChange={(e) => setFile(e.target.files?.[0] ?? null)} className="text-sm" />
      <Button variant="secondary" disabled={!file || busy} onClick={() => file && onImport(file, true)}>Check only</Button>
      <Button disabled={!file || busy} onClick={() => file && onImport(file, false)}>Import</Button>
    </div>
  );
}
