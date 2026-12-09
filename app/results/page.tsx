"use client";
import { useCallback, useEffect, useMemo, useState } from "react";
import { AccessPanel } from "@/components/access";
import { DevBanner } from "@/components/flow";
import { RankingToggle } from "@/components/ranking-toggle";
import { JobCard, type NetworkState } from "@/components/results";
import { LinkButton } from "@/components/ui";
import type { NetworkResponse } from "@/lib/directory/types";
import { applyNetworkCounts, sortMatches, type RankingMode } from "@/lib/ranking";
import type { Match, Profile } from "@/lib/schemas";
import { type JobSourceInfo, loadFlow, saveFlow, useMounted } from "@/lib/session";

export default function ResultsPage() {
  const mounted = useMounted();
  if (!mounted) return null;
  const flow = loadFlow();
  if (!flow.matches) {
    return (
      <div className="mx-auto max-w-md px-4 py-20 text-center">
        <p className="text-muted">No matches yet.</p>
        <LinkButton href="/upload" className="mt-4">Upload your resume</LinkButton>
      </div>
    );
  }
  return (
    <Results
      matches={flow.matches}
      profile={flow.profile}
      mock={flow.mock}
      jobSource={flow.jobSource}
      rankedWith={flow.rankedWith ?? null}
      initialMode={flow.rankingMode ?? "overall"}
    />
  );
}

const select = "rounded-xl border border-line bg-white px-3 py-2 text-sm";

type Props = {
  matches: Match[];
  profile?: Profile;
  mock?: boolean;
  jobSource?: JobSourceInfo;
  rankedWith: string | null;
  initialMode: RankingMode;
};

/** Older saved sessions may lack the newer fields; fill neutral defaults. */
function upgrade(m: Match): Match {
  return {
    ...m,
    alumniCount: m.alumniCount ?? 0,
    locationOk: m.locationOk ?? true,
    breakdown: { ...m.breakdown, network: m.breakdown.network ?? 0 },
  };
}

function Results({ matches: saved, profile, mock, jobSource, rankedWith, initialMode }: Props) {
  const [mode, setMode] = useState<RankingMode>(initialMode);
  const [category, setCategory] = useState("all");
  const [type, setType] = useState("all");
  const [remoteOnly, setRemoteOnly] = useState(false);
  const [minScore, setMinScore] = useState(0);
  const [data, setData] = useState<NetworkResponse | null>(null);
  const [failed, setFailed] = useState(false);

  const base = useMemo(() => saved.map(upgrade), [saved]);
  const companies = useMemo(() => [...new Set(base.map((m) => m.job.company))], [base]);
  const categories = useMemo(() => [...new Set(base.map((m) => m.job.category))], [base]);

  const loadNetwork = useCallback(async () => {
    try {
      const res = await fetch("/api/alumni", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ companies }),
      });
      if (!res.ok) throw new Error();
      setData((await res.json()) as NetworkResponse);
      setFailed(false);
    } catch {
      setFailed(true);
    }
  }, [companies]);

  useEffect(() => {
    // Fetch is async; state is set once the response arrives.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    loadNetwork();
  }, [loadNetwork]);

  const network: NetworkState = failed
    ? { status: "error" }
    : !data
      ? { status: "loading" }
      : { status: "ready", member: data.access.level !== "none", byCompany: data.companies };

  // Fresh counts from the directory → recompute scores locally (no new upload, no AI call).
  const counts = useMemo(
    () => (data ? Object.fromEntries(Object.entries(data.companies).map(([name, c]) => [name, c.stats.total])) : null),
    [data],
  );
  const rescored = useMemo(() => applyNetworkCounts(base, counts), [base, counts]);
  const stale = !!data?.directory.version && !!rankedWith && data.directory.version !== rankedWith;

  const shown = sortMatches(
    rescored.filter(
      (m) =>
        (category === "all" || m.job.category === category) &&
        (type === "all" || m.job.type === type) &&
        (!remoteOnly || m.job.remote) &&
        m.score >= minScore,
    ),
    mode,
  );
  const withAlumni = data ? Object.values(data.companies).filter((c) => c.stats.total > 0).length : null;

  return (
    <div className="mx-auto max-w-4xl px-4 py-10 sm:px-6 sm:py-12">
      <DevBanner show={mock} />
      {jobSource && !jobSource.live && (
        <p className="mb-4 rounded-xl border border-warn/30 bg-amber-50 px-4 py-2 text-sm text-warn">
          {jobSource.notice ? `${jobSource.notice} ` : ""}These are sample listings for demonstration, not confirmed open positions. Use the search links to find current openings.
        </p>
      )}
      {data?.directory.demo && (
        <p className="mb-4 rounded-xl border border-warn/30 bg-amber-50 px-4 py-2 text-sm text-warn">
          Demo mode: the KTP network below is invented sample data, not the real directory.
        </p>
      )}
      {data?.directory.source === "unconfigured" && (
        <p className="mb-4 rounded-xl border border-line bg-white px-4 py-2 text-sm text-muted">
          The KTP alumni directory isn&apos;t connected on this deployment yet, so alumni counts show as 0.
        </p>
      )}

      <h1 className="text-3xl font-bold text-navy">Your matches</h1>
      <p className="mt-2 text-muted">
        {base.length} roles picked for{profile?.name ? ` ${profile.name}` : " you"} from your resume, interests and class year, with the KTP network at each company.
      </p>

      <div className="mt-6">
        <RankingToggle
          mode={mode}
          onChange={(m) => {
            setMode(m);
            saveFlow({ rankingMode: m });
          }}
        />
      </div>

      <section className="mt-6 rounded-2xl bg-navy p-5 text-white shadow-sm sm:p-6" aria-label="Your KTP network">
        <h2 className="text-sm font-semibold uppercase tracking-wide text-white/70">Your KTP network</h2>
        {failed ? (
          <p className="mt-2 text-white/80">
            Couldn&apos;t load the KTP network right now, so scores use the alumni counts from when you were matched.{" "}
            <button type="button" className="underline" onClick={loadNetwork}>Try again</button>
          </p>
        ) : !data ? (
          <p className="mt-2 text-white/80">Checking the KTP network…</p>
        ) : (
          <>
            <p className="mt-2 text-2xl font-bold">
              {withAlumni} of {companies.length}{" "}
              <span className="text-base font-normal text-white/80">matched companies have KTP connections</span>
            </p>
            {stale && (
              <p className="mt-2 text-sm text-white/80">The alumni directory was updated since you were matched; scores have been recalculated with the new counts.</p>
            )}
            <AccessPanel session={data} onChanged={loadNetwork} />
          </>
        )}
      </section>

      <div className="mt-6 flex flex-wrap items-center gap-3" role="group" aria-label="Filters">
        <label className="sr-only" htmlFor="f-cat">Role category</label>
        <select id="f-cat" className={select} value={category} onChange={(e) => setCategory(e.target.value)}>
          <option value="all">All categories</option>
          {categories.map((c) => <option key={c}>{c}</option>)}
        </select>
        <label className="sr-only" htmlFor="f-type">Role type</label>
        <select id="f-type" className={select} value={type} onChange={(e) => setType(e.target.value)}>
          <option value="all">Internship + full-time</option>
          <option value="internship">Internship</option>
          <option value="full-time">Full-time</option>
        </select>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" className="h-4 w-4" checked={remoteOnly} onChange={(e) => setRemoteOnly(e.target.checked)} />
          Remote only
        </label>
        <label className="flex items-center gap-2 text-sm">
          Min match {minScore}%
          <input type="range" min={0} max={100} step={5} value={minScore} onChange={(e) => setMinScore(Number(e.target.value))} />
        </label>
      </div>

      <ol className="mt-6 space-y-4" aria-label={mode === "alumni" ? "Roles sorted by KTP alumni" : "Roles sorted by overall match"}>
        {shown.length === 0 && (
          <li className="rounded-2xl border border-line bg-white p-8 text-center text-muted">
            No roles match these filters. Try lowering the minimum match or clearing filters.
          </li>
        )}
        {shown.map((m) => (
          <li key={m.job.id}>
            <JobCard match={m} network={network} profile={profile} />
          </li>
        ))}
      </ol>
    </div>
  );
}
