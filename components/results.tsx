"use client";
// Results UI: MatchRing, JobCard and its three expandable sections
// (KTP Connections, Interview Insights, Recruiting Contacts).
import { useState, type ReactNode } from "react";
import { Button, Card, Chip } from "@/components/ui";
import { TIER_LABELS, orderConnections, primaryRole } from "@/lib/directory/connections";
import type { CompanyNetwork, Connection, InterviewInsight, RecruiterContact } from "@/lib/directory/types";
import { TEMPLATES, draftMessage, type TemplateId } from "@/lib/messages";
import type { Match, Profile } from "@/lib/schemas";

export function MatchRing({ score }: { score: number }) {
  const r = 26;
  const c = 2 * Math.PI * r;
  const color = score >= 75 ? "var(--ktp-success)" : score >= 55 ? "var(--ktp-accent)" : "var(--ktp-muted)";
  return (
    <div className="relative h-16 w-16 shrink-0" role="img" aria-label={`${score}% overall match`}>
      <svg viewBox="0 0 64 64" className="h-16 w-16 -rotate-90">
        <circle cx="32" cy="32" r={r} fill="none" stroke="var(--ktp-tint-strong)" strokeWidth="6" />
        <circle
          cx="32" cy="32" r={r} fill="none" stroke={color} strokeWidth="6" strokeLinecap="round"
          strokeDasharray={c} strokeDashoffset={c * (1 - score / 100)}
        />
      </svg>
      <span className="absolute inset-0 flex items-center justify-center text-sm font-bold text-navy">{score}%</span>
    </div>
  );
}

/** Network data for the page: loading → ready (counts, plus details for members) or error. */
export type NetworkState =
  | { status: "loading" }
  | { status: "ready"; member: boolean; byCompany: Record<string, CompanyNetwork> }
  | { status: "error" };

const fmtDate = (iso: string | null) =>
  iso ? new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" }) : null;

function daysAgo(iso: string | null) {
  if (!iso) return null;
  const d = Math.floor((Date.now() - Date.parse(iso)) / 86_400_000);
  if (!Number.isFinite(d) || d < 0) return null;
  return d === 0 ? "Posted today" : d === 1 ? "Posted yesterday" : `Posted ${d} days ago`;
}

function Badge({ children, tone = "tint" }: { children: ReactNode; tone?: "tint" | "warn" | "success" }) {
  const tones = {
    tint: "bg-tint text-navy",
    warn: "bg-amber-50 text-warn border border-warn/30",
    success: "bg-green-50 text-success border border-success/30",
  };
  return <span className={`inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium ${tones[tone]}`}>{children}</span>;
}

function Section({ title, count, children }: { title: string; count: number | null; children: ReactNode }) {
  return (
    <details className="group rounded-xl bg-tint/60 px-4 py-3">
      <summary className="flex cursor-pointer list-none items-center gap-2 text-sm font-semibold text-navy">
        <span aria-hidden className="inline-block transition-transform group-open:rotate-90">▸</span>
        {title}
        {count !== null && <span className="rounded-full bg-white px-2 py-0.5 text-xs">{count}</span>}
      </summary>
      <div className="mt-3">{children}</div>
    </details>
  );
}

const muted = "text-sm text-muted";
const lockedText = "Sign in as a KTP member (top of the page) to see this.";

export function JobCard({ match, network, profile }: { match: Match; network: NetworkState; profile?: Profile }) {
  const { job } = match;
  const info = network.status === "ready" ? network.byCompany[job.company] : undefined;
  const stats = info?.stats;
  const count = stats?.total ?? match.alumniCount;
  const live = job.freshness === "live";

  return (
    <Card className="p-5 transition-shadow hover:shadow-md sm:p-6">
      <div className="flex gap-4" data-company={job.company} data-alumni-count={match.alumniCount}>
        <MatchRing score={match.score} />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="font-semibold text-ink">{job.title}</h3>
            {live ? <Badge tone="success">{daysAgo(job.postedAt) ?? "Live listing"}</Badge> : <Badge tone="warn">Sample listing</Badge>}
          </div>
          <p className="text-sm text-muted">
            <span className="font-medium text-ink">{job.company}</span> · {job.location}
            {job.remote && " · Remote OK"} · {job.type === "internship" ? "Internship" : "Full-time"}
          </p>

          <p className="mt-2 text-sm text-navy">
            <span className="font-semibold">{count} KTP {count === 1 ? "connection" : "connections"}</span>
            {stats && stats.total > 0 && (
              <span className="text-muted"> · {stats.current} current · {stats.historical} former</span>
            )}
          </p>

          {match.reason && <p className="mt-3 text-sm text-ink">{match.reason}</p>}

          {(match.matchedSkills.length > 0 || match.missingSkills.length > 0) && (
            <div className="mt-3 space-y-1.5">
              {match.matchedSkills.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-xs text-muted">You have:</span>
                  {match.matchedSkills.map((s) => <Chip key={s}>{s}</Chip>)}
                </div>
              )}
              {match.missingSkills.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-xs text-muted">To build:</span>
                  {match.missingSkills.map((s) => <Chip key={s} outlined>{s}</Chip>)}
                </div>
              )}
            </div>
          )}

          <a href={job.url} target="_blank" rel="noopener noreferrer" className="mt-3 inline-block text-sm font-medium text-accent hover:underline">
            {live ? "Apply on the employer's site ↗" : "Search for current openings ↗"}
          </a>
        </div>
      </div>

      <div className="mt-4 space-y-2">
        <Section title="KTP Connections" count={network.status === "ready" ? count : null}>
          <NetworkBody network={network} empty={`No KTP members have reported working at ${job.company} yet.`}>
            {info?.connections && (
              <ConnectionList people={info.connections} hidden={info.hiddenCount ?? 0} match={match} profile={profile} />
            )}
          </NetworkBody>
        </Section>
        <Section title="Interview Insights" count={stats ? stats.insights : null}>
          <NetworkBody network={network} empty="">
            {info?.insights && <InsightList items={info.insights} company={job.company} />}
          </NetworkBody>
        </Section>
        <Section title="Recruiting Contacts" count={stats ? stats.recruiters : null}>
          <NetworkBody network={network} empty="">
            {info?.recruiters && <RecruiterList items={info.recruiters} company={job.company} />}
          </NetworkBody>
        </Section>
      </div>
    </Card>
  );
}

function NetworkBody({ network, children, empty }: { network: NetworkState; children: ReactNode; empty: string }) {
  if (network.status === "loading") return <p className={muted}>Loading…</p>;
  if (network.status === "error") return <p className={muted}>Couldn&apos;t load KTP network data right now.</p>;
  if (!network.member) return <p className={muted}>{lockedText}</p>;
  return <>{children ?? (empty && <p className={muted}>{empty}</p>)}</>;
}

// ---------- KTP Connections ----------

function roleLine(r: Connection["roles"][number]) {
  const status = r.category === "current" ? (r.isInternship ? "Current intern" : "Current") : r.category === "incoming" ? "Incoming" : r.isInternship ? "Former intern" : "Former";
  return { status, text: r.role ?? "Role not listed" };
}

function ConnectionList({ people, hidden, match, profile }: { people: Connection[]; hidden: number; match: Match; profile?: Profile }) {
  const [openId, setOpenId] = useState<string | null>(null);
  const ordered = orderConnections(people, match.job);
  if (!ordered.length) {
    return (
      <p className={muted}>
        {hidden > 0
          ? `${hidden} KTP ${hidden === 1 ? "member has" : "members have"} worked at ${match.job.company} but asked not to be contacted.`
          : `No KTP members have reported working at ${match.job.company} yet.`}
      </p>
    );
  }
  return (
    <div>
      <p className="mb-3 text-xs text-muted">
        Potential networking connections from the KTP directory. Working at a company doesn&apos;t mean someone can refer you; ask for a conversation or advice first.
      </p>
      <ul className="space-y-3">
        {ordered.map(({ person: p, tier }) => (
          <li key={p.id} className="rounded-xl bg-white p-3 shadow-sm">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="min-w-0">
                <p className="font-medium text-ink">
                  {p.name}{" "}
                  <span className="ml-1 rounded-full bg-tint px-2 py-0.5 text-xs font-normal text-navy">{TIER_LABELS[tier - 1]}</span>
                </p>
                <p className="text-xs text-muted">
                  {[p.pledgeClass, p.status === "alumni" ? "Alum" : p.status === "active" ? "Active member" : null].filter(Boolean).join(" · ")}
                </p>
                {p.roles.map((r, i) => {
                  const line = roleLine(r);
                  return (
                    <p key={i} className="mt-1 text-sm text-ink">
                      {line.text} · {r.companyName}{" "}
                      <span className="text-xs text-muted">({line.status}{r.periodText ? `, ${r.periodText}` : ""})</span>
                    </p>
                  );
                })}
              </div>
              <div className="flex flex-wrap gap-3 text-sm">
                {p.linkedinUrl && (
                  <a className="font-medium text-accent hover:underline" href={p.linkedinUrl} target="_blank" rel="noopener noreferrer">LinkedIn</a>
                )}
                {p.email ? (
                  <a className="break-all font-medium text-accent hover:underline" href={`mailto:${p.email}`}>{p.email}</a>
                ) : (
                  <span className="text-xs text-muted">Contact details not shared</span>
                )}
              </div>
            </div>
            {openId === p.id ? (
              <IntroEditor person={p} match={match} profile={profile} onClose={() => setOpenId(null)} />
            ) : (
              <Button variant="secondary" className="mt-3 px-3 py-1.5 text-xs" onClick={() => setOpenId(p.id)}>
                Draft introduction
              </Button>
            )}
          </li>
        ))}
      </ul>
      {hidden > 0 && (
        <p className="mt-3 text-xs text-muted">
          +{hidden} more {hidden === 1 ? "member" : "members"} counted above who asked not to be contacted.
        </p>
      )}
    </div>
  );
}

function IntroEditor({ person, match, profile, onClose }: { person: Connection; match: Match; profile?: Profile; onClose: () => void }) {
  const make = (t: TemplateId) =>
    draftMessage({ template: t, person, role: primaryRole(person, match.job), company: match.job.company, jobTitle: match.job.title, profile });
  const [template, setTemplate] = useState<TemplateId>("advice");
  const [text, setText] = useState(() => make("advice"));
  const [copied, setCopied] = useState(false);
  const id = `intro-${person.id}`;
  return (
    <div className="mt-3">
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <label htmlFor={`${id}-t`} className="text-xs font-medium text-ink">Template</label>
        <select
          id={`${id}-t`}
          value={template}
          onChange={(e) => {
            const t = e.target.value as TemplateId;
            setTemplate(t);
            setText(make(t));
            setCopied(false);
          }}
          className="rounded-lg border border-line bg-white px-2 py-1 text-xs"
        >
          {TEMPLATES.map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}
        </select>
      </div>
      <label className="sr-only" htmlFor={id}>Introduction message</label>
      <textarea id={id} rows={9} className="w-full rounded-xl border border-line p-3 text-sm" value={text} onChange={(e) => { setText(e.target.value); setCopied(false); }} />
      <div className="mt-2 flex flex-wrap gap-2">
        <Button
          className="px-3 py-1.5 text-xs"
          onClick={async () => {
            await navigator.clipboard.writeText(text);
            setCopied(true);
          }}
        >
          {copied ? "Copied ✓" : "Copy to clipboard"}
        </Button>
        {person.email && (
          <a
            className="inline-flex items-center rounded-xl border border-line bg-white px-3 py-1.5 text-xs font-semibold text-navy hover:bg-tint"
            href={`mailto:${person.email}?subject=${encodeURIComponent(`KTP member reaching out about ${match.job.company}`)}&body=${encodeURIComponent(text)}`}
          >
            Open in email app
          </a>
        )}
        <Button variant="ghost" className="px-3 py-1.5 text-xs" onClick={onClose}>Close</Button>
      </div>
      <p className="mt-1 text-xs text-muted">Nothing is sent automatically. Review and personalize before sending.</p>
    </div>
  );
}

// ---------- Interview Insights ----------

function InsightList({ items, company }: { items: InterviewInsight[]; company: string }) {
  if (!items.length) return <p className={muted}>No KTP members have shared an interview experience at {company} yet.</p>;
  return (
    <ul className="space-y-3">
      {items.slice(0, 8).map((x) => (
        <li key={x.id} className="rounded-xl bg-white p-3 shadow-sm">
          <p className="font-medium text-ink">{x.role ?? "Role not specified"}</p>
          <p className="text-xs text-muted">
            {[x.season, x.roleType === "internship" ? "Internship" : x.roleType === "full-time" ? "Full-time" : null, x.submittedAt ? `Shared ${fmtDate(x.submittedAt)}` : null, x.submitterName ? `by ${x.submitterName}` : null]
              .filter(Boolean)
              .join(" · ")}
          </p>
          {x.stages.length > 0 && (
            <ol className="mt-2 flex flex-wrap gap-1.5" aria-label="Interview stages">
              {x.stages.map((s, i) => (
                <li key={i} className="rounded-full bg-tint px-2 py-0.5 text-xs text-navy">
                  {i + 1}. {s}
                </li>
              ))}
            </ol>
          )}
          {x.details && <p className="mt-2 whitespace-pre-line text-sm text-ink">{x.details}</p>}
          {x.additionalInfo && (
            <p className="mt-2 whitespace-pre-line text-sm text-ink">
              <span className="font-medium">Advice: </span>{x.additionalInfo}
            </p>
          )}
          {x.sourceFormat === "pdf" && <p className="mt-2 text-xs text-muted">Imported from a PDF printout; some text may be cut off.</p>}
        </li>
      ))}
      {items.length > 8 && <p className={muted}>+{items.length - 8} older experiences.</p>}
    </ul>
  );
}

// ---------- Recruiting Contacts ----------

function RecruiterList({ items, company }: { items: RecruiterContact[]; company: string }) {
  if (!items.length) {
    return <p className={muted}>No recruiter contacts have been shared for {company}. Try the company&apos;s careers page or a career-fair table.</p>;
  }
  return (
    <div>
      <p className="mb-3 text-xs text-muted">
        Shared by KTP members after their own recruiting. Recruiters change roles often, so treat unverified contacts as possibly out of date.
      </p>
      <ul className="space-y-2">
        {items.map((r) => (
          <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-white p-3 shadow-sm">
            <div className="min-w-0">
              <p className="font-medium text-ink">{r.name ?? "Name not given"}</p>
              <a href={`mailto:${r.email}`} className="break-all text-sm text-accent hover:underline">{r.email}</a>
            </div>
            <div className="text-right text-xs text-muted">
              {r.sourceDate && <p>Shared {fmtDate(r.sourceDate)}</p>}
              {r.verificationStatus === "verified" ? (
                <Badge tone="success">Verified{r.verifiedAt ? ` ${fmtDate(r.verifiedAt)}` : ""}</Badge>
              ) : (
                <Badge tone="warn">Not verified</Badge>
              )}
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}
