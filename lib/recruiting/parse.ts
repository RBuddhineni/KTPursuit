/**
 * Recruiting Process Information Intake Form responses → RecruitingImport.
 *
 * Input is a plain 2-D array (header row first), so it works for a CSV export of the form's
 * response sheet, the Sheets API, or the PDF table extractor (lib/recruiting/pdf.ts).
 *
 * These records are interview experiences, NOT employment: someone who interviewed at a
 * company is never counted as an employee there.
 */
import { companyDisplayName, normalizeCompany } from "@/lib/alumni/companies";
import { stableHash } from "@/lib/directory/hash";
import type { RecruiterContactRecord, RecruitingExperienceRecord, RecruitingImport } from "@/lib/directory/types";

type Col = "timestamp" | "submitter" | "company" | "role" | "stages" | "details" | "recruiter" | "additional";

// Order matters: "Company Name" and "recruiter name" both contain "name".
const RULES: [RegExp, Col][] = [
  [/timestamp|submitted at|date submitted/, "timestamp"],
  [/recruiter/, "recruiter"],
  [/stage/, "stages"],
  [/detail|questions were asked|vibe/, "details"],
  [/any other|additional|helpful to know|comments/, "additional"],
  [/company/, "company"],
  [/role|position/, "role"],
  [/your name|^name/, "submitter"],
];

export function classifyRecruitingHeader(h: string): Col | null {
  const t = h.toLowerCase().replace(/\s+/g, " ").trim();
  for (const [re, col] of RULES) if (re.test(t)) return col;
  return null;
}

const EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/g;
const PERSONAL_DOMAINS = /@(gmail|yahoo|hotmail|outlook|icloud|aol|umich)\./i;
const NAME_RE = /^[A-Z][A-Za-z'’.-]+(?:\s+(?:[A-Z]\.?|[A-Z][A-Za-z'’.-]+)){0,3}$/;

/** "Jane Doe (jdoe@example.com)", "John Roe - jroe@example.com", "Name <email>", bare emails. */
export function parseRecruiters(cell: string): { name: string | null; email: string; personalDomain: boolean }[] {
  const out: { name: string | null; email: string; personalDomain: boolean }[] = [];
  const seen = new Set<string>();
  const matches = [...cell.matchAll(EMAIL_RE)];
  const cleanName = (s: string) => {
    const t = s
      .replace(/\([^)]*\)?/g, " ") // drop remarks: "(Senior Recruiter)"
      .replace(/\b(recruiters?|interviewers?|contact|email|e-mail)\s*:/gi, " ")
      .replace(/[()<>\[\]:|/,]+/g, " ")
      .replace(/^[\s\-–—]+|[\s\-–—]+$/g, "")
      .replace(/\s+/g, " ")
      .trim();
    const words = t.split(" ").filter(Boolean).slice(-4).join(" ");
    return NAME_RE.test(words) ? words : null;
  };
  matches.forEach((m, idx) => {
    const email = m[0].toLowerCase().replace(/\.$/, "");
    const start = m.index ?? 0;
    const prevEnd = idx > 0 ? (matches[idx - 1].index ?? 0) + matches[idx - 1][0].length : 0;
    const nextStart = idx + 1 < matches.length ? matches[idx + 1].index ?? cell.length : cell.length;
    // Name before the email, on the same line/segment: "Jane Doe (jane@x.com)", "Jane Doe, jane@x.com"
    // When the cell wrapped right before the email ("Jane Doe\n(jane@x.com)"), use the line above.
    const segments = cell.slice(prevEnd, start).split(/\n|;|\band\b/);
    let before = (segments.pop() ?? "").replace(/^[\s,]+/, "");
    if (!/[A-Za-z]/.test(before) && segments.length) before = segments.pop() ?? "";
    // …or after it: "jane@x.com - Jane Doe"
    const after = cell.slice(start + m[0].length, nextStart).split(/\n|;|,/)[0] ?? "";
    const name = cleanName(before) ?? (/^\s*[-–—:]/.test(after) ? cleanName(after) : null);
    if (seen.has(email)) return;
    seen.add(email);
    out.push({ name, email, personalDomain: PERSONAL_DOMAINS.test(email) });
  });
  return out;
}

export function parseSeason(role: string): string | null {
  const m = role.match(/\b(spring|summer|fall|autumn|winter)[\s,]*['’]?\s*(\d{4}|\d{2})\b/i)
    ?? role.match(/\b(\d{4})\s+(spring|summer|fall|autumn|winter)\b/i);
  if (!m) {
    const short = role.match(/\b([FWS])['’]?(\d{2})\b/); // "F25", "S'26"
    if (!short) return null;
    return `${{ F: "Fall", W: "Winter", S: "Summer" }[short[1] as "F" | "W" | "S"]} 20${short[2]}`;
  }
  const [season, year] = /\d/.test(m[1]) ? [m[2], m[1]] : [m[1], m[2]];
  const y = year.length === 2 ? `20${year}` : year;
  const s = season.toLowerCase() === "autumn" ? "Fall" : season[0].toUpperCase() + season.slice(1).toLowerCase();
  return `${s} ${y}`;
}

export function parseRoleType(role: string): "internship" | "full-time" | "unknown" {
  if (/\bintern(ship)?s?\b|co-?op/i.test(role)) return "internship";
  if (/new ?grad|full[- ]?time|\bft\b|university grad|entry[- ]level/i.test(role)) return "full-time";
  return "unknown";
}

export function parseStages(cell: string): string[] {
  const parts = cell
    .split(/\r?\n|->|→|=>|>|\bthen\b|,(?![^(]*\))/i)
    .map((s) => s.replace(/^\s*(?:\d+\s*[.)]|[-*•])\s*/, "").replace(/\s+/g, " ").trim())
    .filter((s) => s.length > 1);
  return parts.slice(0, 12).map((s) => (s.length > 140 ? `${s.slice(0, 137)}…` : s));
}

/** "10/10/2024 11:45:58" (Google Forms) → ISO. Treated as UTC; only the date is shown. */
export function parseFormTimestamp(text: string): string | null {
  const m = text.trim().match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:\s+(\d{1,2}):(\d{2})(?::(\d{2}))?)?/);
  if (m) {
    const [, mo, d, y, h = "0", mi = "0", s = "0"] = m;
    const date = new Date(Date.UTC(+y, +mo - 1, +d, +h, +mi, +s));
    return Number.isNaN(date.getTime()) ? null : date.toISOString();
  }
  const t = Date.parse(text);
  return Number.isNaN(t) ? null : new Date(t).toISOString();
}

const nz = (s: string | undefined) => (s && s.trim() ? s.trim() : null);

export function normalizeRecruitingRows(
  values: string[][],
  opts: { sourceFormat: "csv" | "pdf" | "google_sheets"; sourceRef?: string | null; now?: Date },
): RecruitingImport {
  const now = opts.now ?? new Date();
  const warnings: string[] = [];
  const [header = [], ...rows] = values;
  const cols = new Map<Col, number>();
  header.forEach((h, i) => {
    const c = classifyRecruitingHeader(h ?? "");
    if (c && !cols.has(c)) cols.set(c, i);
  });
  if (!cols.has("company")) {
    return {
      generatedAt: now.toISOString(), sourceFormat: opts.sourceFormat, sourceRef: opts.sourceRef ?? null,
      experiences: [], warnings: ["No 'Company Name' column found; nothing imported."],
      stats: { rowsRead: rows.length, rowsSkipped: rows.length, experiences: 0, recruiters: 0, needingReview: 0 },
    };
  }

  const byKey = new Map<string, RecruitingExperienceRecord>();
  let skipped = 0;
  rows.forEach((cells, idx) => {
    const get = (c: Col) => {
      const i = cols.get(c);
      return i === undefined ? "" : (cells[i] ?? "").trim();
    };
    const rowNo = idx + 2;
    const companyText = get("company").replace(/\s+/g, " ");
    if (!cells.some((c) => (c ?? "").trim())) return;
    if (!companyText) {
      skipped++;
      warnings.push(`Row ${rowNo}: no company; skipped.`);
      return;
    }
    const companyKey = normalizeCompany(companyText);
    if (!companyKey) {
      skipped++;
      warnings.push(`Row ${rowNo}: company name is unreadable; skipped.`);
      return;
    }
    const companyName = companyDisplayName(companyKey, companyText);
    const role = nz(get("role"));
    const tsText = nz(get("timestamp"));
    const submittedAt = tsText ? parseFormTimestamp(tsText) : null;
    const stagesText = nz(get("stages"));
    const recruiterText = nz(get("recruiter"));
    const reviewReasons: string[] = [];
    if (opts.sourceFormat === "pdf") reviewReasons.push("Imported from a PDF printout; long answers may be cut off.");
    if (!role) reviewReasons.push("No role given.");
    if (tsText && !submittedAt) reviewReasons.push("Couldn't read the submission timestamp.");

    const parsedRecruiters = recruiterText ? parseRecruiters(recruiterText) : [];
    if (recruiterText && parsedRecruiters.length === 0) reviewReasons.push("Recruiter field has no valid email address.");
    if (parsedRecruiters.some((r) => r.personalDomain)) reviewReasons.push("A recruiter email uses a personal domain; verify before sharing.");
    const recruiters: RecruiterContactRecord[] = parsedRecruiters.map((r) => ({
      companyKey, companyName, name: r.name, email: r.email, sourceDate: submittedAt,
    }));

    const sourceKey = stableHash(
      submittedAt ? `${submittedAt}|${companyKey}` : `${companyKey}|${role ?? ""}|${get("submitter")}|${get("details").slice(0, 80)}`,
    );
    const record: RecruitingExperienceRecord = {
      sourceKey,
      submittedAt,
      submittedAtText: tsText,
      submitterName: nz(get("submitter")),
      companyKey,
      companyName,
      companyText,
      role,
      roleType: parseRoleType(role ?? ""),
      season: parseSeason(role ?? ""),
      stages: stagesText ? parseStages(stagesText) : [],
      stagesText,
      details: nz(get("details")),
      additionalInfo: nz(get("additional")),
      recruiterText,
      sourceFormat: opts.sourceFormat,
      needsReview: reviewReasons.length > 0,
      reviewReasons,
      recruiters,
    };
    if (byKey.has(sourceKey)) warnings.push(`Row ${rowNo}: duplicate of an earlier response; kept the later one.`);
    byKey.set(sourceKey, record);
  });

  const experiences = [...byKey.values()];
  return {
    generatedAt: now.toISOString(),
    sourceFormat: opts.sourceFormat,
    sourceRef: opts.sourceRef ?? null,
    experiences,
    warnings,
    stats: {
      rowsRead: rows.filter((r) => r.some((c) => (c ?? "").trim())).length,
      rowsSkipped: skipped,
      experiences: experiences.length,
      recruiters: experiences.reduce((n, e) => n + e.recruiters.length, 0),
      needingReview: experiences.filter((e) => e.needsReview).length,
    },
  };
}
