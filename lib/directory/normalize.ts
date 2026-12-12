/**
 * Directory sheet rows → normalized DirectorySnapshot.
 *
 * Works on plain 2-D string arrays, so the same code handles the Google Sheets API response,
 * a CSV export of the same tabs, and test fixtures.
 *
 * Privacy rules applied here:
 *  - Phone numbers are dropped and never stored (not even in the raw copy).
 *  - "On Email List?" is kept only in the raw copy and never treated as contact permission.
 *  - Contact permission comes only from the "Contact Y/N" column; anything unclear is "unknown".
 *
 * Deduplication: rows are merged when they share an email address, or when they share the
 * same name AND pledge class and their emails don't conflict. Never by name alone.
 */
import { companyDisplayName } from "@/lib/alumni/companies";
import { parseExperienceCell } from "./parse-entry";
import type {
  CompanyRecord,
  ContactPermission,
  DirectorySnapshot,
  ExperienceRecord,
  MemberRecord,
  MemberStatus,
  SourceRef,
} from "./types";

const NO_EMAIL_REASON = "No email address; can't reliably match this person across tabs.";

export type SheetTab = { title: string; values: string[][] };

export type NormalizeOptions = {
  now?: Date;
  /** Tabs whose rows are all alumni (e.g. "Alumni (pre-2022)"). Default: titles containing "alumni (" or "pre-20". */
  historicalTab?: (title: string) => boolean;
  sourceKind?: DirectorySnapshot["source"]["kind"];
  sourceRef?: string | null;
};

// ---------- Column detection ----------

export type Field =
  | "name" | "firstName" | "lastName" | "pledgeClass" | "email" | "lastUpdate" | "onEmailList"
  | "phone" | "gradSemester" | "major" | "contact" | "current" | "role" | "location" | "past" | "linkedin";

/** Ordered rules: the first match wins, so more specific headers come first. */
const HEADER_RULES: [RegExp, Field][] = [
  [/email list|mailing list|listserv/, "onEmailList"],
  [/phone|cell|mobile/, "phone"],
  [/linked ?in/, "linkedin"],
  [/e ?mail/, "email"],
  [/last updat|updated|timestamp/, "lastUpdate"],
  [/major|concentration|field of study/, "major"],
  [/pledge|ktp class|^class$|initiation/, "pledgeClass"],
  [/grad|class of|graduation/, "gradSemester"],
  [/contact/, "contact"],
  [/location|city|based in/, "location"],
  [/past|previous|prior|history|internships/, "past"],
  [/current|employer|^company|^school company|workplace|occupation/, "current"],
  [/^first name$|^first$/, "firstName"],
  [/^last name$|^last$|surname/, "lastName"],
  [/^(role|title|position|job title)$/, "role"],
  [/name|member|brother/, "name"],
];

const normHeader = (h: string) => h.toLowerCase().replace(/[^a-z0-9/ ]+/g, " ").replace(/\s+/g, " ").trim();

export function classifyHeader(header: string): Field | null {
  const h = normHeader(header);
  if (!h) return null;
  for (const [re, field] of HEADER_RULES) if (re.test(h)) return field;
  return null;
}

type ColumnMap = { fields: Map<number, Field>; headers: string[]; headerRow: number; warnings: string[] };

export function mapColumns(values: string[][]): ColumnMap | null {
  let best: { row: number; score: number } | null = null;
  for (let r = 0; r < Math.min(5, values.length); r++) {
    const score = (values[r] ?? []).filter((c) => classifyHeader(c ?? "") !== null).length;
    if (score >= 3 && (!best || score > best.score)) best = { row: r, score };
  }
  if (!best) return null;
  const headers = (values[best.row] ?? []).map((h) => (h ?? "").trim());
  const fields = new Map<number, Field>();
  const taken = new Set<Field>();
  headers.forEach((h, i) => {
    const f = classifyHeader(h);
    if (!f) return;
    // Multiple email columns are fine (personal + umich); other fields use the first column.
    if (taken.has(f) && f !== "email") return;
    fields.set(i, f);
    taken.add(f);
  });
  const warnings: string[] = [];
  // The member-name column is the first column; it is sometimes left without a header.
  if (!taken.has("name") && !taken.has("firstName") && headers.length && !fields.has(0)) {
    fields.set(0, "name");
    taken.add("name");
    warnings.push("Name column had no recognizable header; using the first column.");
  }
  if (!taken.has("name") && !taken.has("firstName")) warnings.push("No name column found.");
  if (!taken.has("contact")) warnings.push("No 'Contact Y/N' column found; everyone's contact permission is 'unknown'.");
  if (!taken.has("current") && !taken.has("past")) warnings.push("No company/role columns found.");
  return { fields, headers, headerRow: best.row, warnings };
}

// ---------- Field parsers ----------

const EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
const LINKEDIN_RE = /(?:https?:\/\/)?(?:[a-z]{2,3}\.)?linkedin\.com\/in\/[A-Za-z0-9\-_%.]+\/?/i;

export function parseEmails(text: string): string[] {
  return [...new Set((text.match(EMAIL_RE) ?? []).map((e) => e.toLowerCase().replace(/\.$/, "")))];
}

export function parseContactPermission(text: string): ContactPermission {
  const t = text.trim().toLowerCase();
  if (!t) return "unknown";
  if (/^(n|no|false|0|do not|don'?t|nope|not)\b/.test(t)) return "no";
  if (/^(y|yes|true|1|ok|okay|sure|yep|yeah)\b/.test(t)) return "yes";
  return "unknown";
}

function termEnd(season: string, yearText: string): Date | null {
  let year = Number(yearText);
  if (!Number.isFinite(year)) return null;
  if (yearText.length === 2) year += 2000;
  if (year < 1990 || year > 2100) return null;
  const s = season.toLowerCase();
  if (/^(w|wn|win|winter)/.test(s)) return new Date(Date.UTC(year, 3, 30)); // Winter term ends in April
  if (/^(sp|spr|spring|s|su|sum|summer)/.test(s)) return new Date(Date.UTC(year, 7, 31));
  if (/^(f|fa|fall|au|autumn)/.test(s)) return new Date(Date.UTC(year, 11, 31));
  const months = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
  const m = months.findIndex((x) => s.startsWith(x));
  if (m >= 0) return new Date(Date.UTC(year, m + 1, 0));
  return null;
}

/**
 * Alumni vs active member, from the grad semester. "W25", "Winter 2025", "F'26", "May 2024",
 * "2025" all work. Anything we can't read is "unknown" (we never guess).
 */
export function classifyGradSemester(text: string | null, now: Date): MemberStatus {
  const t = (text ?? "").trim();
  if (!t) return "unknown";
  let end: Date | null = null;
  const seasonal = t.match(/\b([a-z]+)\.?\s*['’]?\s*(\d{4}|\d{2})\b/i);
  if (seasonal) end = termEnd(seasonal[1], seasonal[2]);
  if (!end) {
    const year = t.match(/^(?:class of\s*)?['’]?(\d{4}|\d{2})$/i);
    if (year) {
      const y = year[1].length === 2 ? 2000 + Number(year[1]) : Number(year[1]);
      if (y >= 1990 && y <= 2100) end = new Date(Date.UTC(y, 4, 31)); // spring commencement
    }
  }
  if (!end) return "unknown";
  return end.getTime() < now.getTime() ? "alumni" : "active";
}

function parseUpdateDate(text: string | null): number | null {
  if (!text) return null;
  const t = Date.parse(text);
  return Number.isNaN(t) ? null : t;
}

const normName = (s: string) =>
  s.toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g, "").replace(/[^a-z ]+/g, " ").replace(/\s+/g, " ").trim();

const nonEmpty = (s: string | undefined | null) => (s && s.trim() ? s.trim() : null);

// ---------- Rows → partial members ----------

type RowMember = {
  tabIndex: number;
  ref: SourceRef;
  fullName: string;
  emails: string[];
  linkedinUrl: string | null;
  pledgeClass: string | null;
  gradSemester: string | null;
  major: string | null;
  status: MemberStatus;
  contactPermission: ContactPermission;
  currentLocation: string | null;
  currentText: string | null;
  pastText: string | null;
  updatedAt: number | null;
  experiences: ExperienceRecord[];
  reviewReasons: string[];
};

const defaultHistorical = (title: string) => /pre[- ]?20\d\d|alumni \(/i.test(title);

function rowsFromTab(tab: SheetTab, tabIndex: number, opts: Required<Pick<NormalizeOptions, "now" | "historicalTab">>) {
  const cols = mapColumns(tab.values);
  const warnings: string[] = [];
  if (!cols) {
    warnings.push(`Tab "${tab.title}": couldn't find a header row; tab skipped.`);
    return { rows: [] as RowMember[], warnings, read: 0, skipped: 0 };
  }
  warnings.push(...cols.warnings.map((w) => `Tab "${tab.title}": ${w}`));
  const historical = opts.historicalTab(tab.title);
  const rows: RowMember[] = [];
  let read = 0;
  let skipped = 0;

  for (let r = cols.headerRow + 1; r < tab.values.length; r++) {
    const cells = tab.values[r] ?? [];
    if (!cells.some((c) => (c ?? "").trim())) continue;
    read++;
    const get = (f: Field) => {
      for (const [i, field] of cols.fields) if (field === f) return (cells[i] ?? "").trim();
      return "";
    };
    const raw: Record<string, string> = {};
    cols.headers.forEach((h, i) => {
      if (cols.fields.get(i) === "phone") return; // never store phone numbers
      const v = (cells[i] ?? "").trim();
      if (v) raw[h || `column ${i + 1}`] = v;
    });

    const fullName = nonEmpty(get("name")) ?? nonEmpty(`${get("firstName")} ${get("lastName")}`);
    const rowNumber = r + 1;
    if (!fullName) {
      skipped++;
      warnings.push(`Tab "${tab.title}" row ${rowNumber}: no name; skipped.`);
      continue;
    }
    const emails: string[] = [];
    for (const [i, field] of cols.fields) if (field === "email") emails.push(...parseEmails(cells[i] ?? ""));
    const linkedinCell = get("linkedin");
    const linkedinMatch = (linkedinCell || cells.join(" ")).match(LINKEDIN_RE);
    const linkedinUrl = linkedinMatch ? (linkedinMatch[0].startsWith("http") ? linkedinMatch[0] : `https://${linkedinMatch[0]}`) : null;

    const role = nonEmpty(get("role"));
    let currentText = nonEmpty(get("current"));
    if (role && currentText && !currentText.toLowerCase().includes(role.toLowerCase())) currentText = `${role} at ${currentText}`;
    const pastText = nonEmpty(get("past"));
    const gradSemester = nonEmpty(get("gradSemester"));
    const lastUpdate = nonEmpty(get("lastUpdate"));

    const experiences = [
      ...parseExperienceCell(currentText, "current"),
      ...parseExperienceCell(pastText, "past"),
    ];
    // On the historical tab, a "current" position is current as of that old sheet: treat as past.
    if (historical) for (const e of experiences) if (e.category === "current") e.category = "past";

    const reviewReasons: string[] = [];
    if (!emails.length) reviewReasons.push(NO_EMAIL_REASON);

    rows.push({
      tabIndex,
      ref: { tab: tab.title, row: rowNumber, lastUpdate, raw },
      fullName: fullName.replace(/\s+/g, " "),
      emails: [...new Set(emails)],
      linkedinUrl,
      pledgeClass: nonEmpty(get("pledgeClass")),
      gradSemester,
      major: nonEmpty(get("major")),
      status: historical ? "alumni" : classifyGradSemester(gradSemester, opts.now),
      contactPermission: parseContactPermission(get("contact")),
      currentLocation: nonEmpty(get("location")),
      currentText,
      pastText,
      updatedAt: parseUpdateDate(lastUpdate),
      experiences,
      reviewReasons,
    });
  }
  return { rows, warnings, read, skipped };
}

// ---------- Dedupe + merge ----------

class UnionFind {
  parent: number[];
  constructor(n: number) { this.parent = Array.from({ length: n }, (_, i) => i); }
  find(i: number): number { return this.parent[i] === i ? i : (this.parent[i] = this.find(this.parent[i])); }
  union(a: number, b: number) { this.parent[this.find(a)] = this.find(b); }
}

/** Newest row first; ties go to the earlier tab (the main "Alumni + Actives" tab comes first). */
function byPriority(a: RowMember, b: RowMember) {
  if (a.updatedAt !== null && b.updatedAt !== null && a.updatedAt !== b.updatedAt) return b.updatedAt - a.updatedAt;
  if (a.tabIndex !== b.tabIndex) return a.tabIndex - b.tabIndex;
  return a.ref.row - b.ref.row;
}

function mergeGroup(rows: RowMember[]): MemberRecord {
  const sorted = [...rows].sort(byPriority);
  const primary = sorted[0];
  const pick = <K extends keyof RowMember>(k: K) => sorted.map((r) => r[k]).find((v) => v !== null && v !== "") ?? null;
  const emails = [...new Set(sorted.flatMap((r) => r.emails))];

  // Experiences: union, deduped. "Current" positions from older rows are no longer current.
  const experiences: ExperienceRecord[] = [];
  const seen = new Set<string>();
  sorted.forEach((r, idx) => {
    for (const e of r.experiences) {
      const exp = idx > 0 && e.category === "current" ? { ...e, category: "past" as const } : e;
      const dedupeKey = `${exp.companyKey ?? exp.rawText.toLowerCase()}|${(exp.role ?? "").toLowerCase()}|${exp.isInternship}`;
      if (seen.has(dedupeKey)) {
        // Keep the "current" version if one row says current and another says past.
        if (exp.category === "current") {
          const i = experiences.findIndex((x) => `${x.companyKey ?? x.rawText.toLowerCase()}|${(x.role ?? "").toLowerCase()}|${x.isInternship}` === dedupeKey);
          if (i >= 0) experiences[i] = exp;
        }
        continue;
      }
      seen.add(dedupeKey);
      experiences.push(exp);
    }
  });

  // Contact permission: any explicit "no" wins; otherwise the newest explicit answer.
  const perms = sorted.map((r) => r.contactPermission);
  const contactPermission: ContactPermission = perms.includes("no") ? "no" : perms.find((p) => p !== "unknown") ?? "unknown";
  const status: MemberStatus = primary.status !== "unknown" ? primary.status : sorted.find((r) => r.status !== "unknown")?.status ?? "unknown";

  // A row without an email that merged with a row that has one is no longer a problem.
  const reviewReasons = [...new Set(sorted.flatMap((r) => r.reviewReasons))].filter((r) => !(emails.length && r === NO_EMAIL_REASON));
  if (experiences.some((e) => e.needsReview)) reviewReasons.push("Some company/role entries couldn't be parsed confidently.");

  const normalizedName = normName(primary.fullName);
  const identityKey = emails.length
    ? `email:${[...emails].sort()[0]}`
    : primary.pledgeClass
      ? `name:${normalizedName}|class:${normName(primary.pledgeClass)}`
      : `row:${primary.ref.tab}:${primary.ref.row}`;
  if (identityKey.startsWith("row:")) reviewReasons.push("No email or pledge class; identity is tied to the sheet row.");

  return {
    identityKey,
    fullName: primary.fullName,
    email: primary.emails[0] ?? emails[0] ?? null,
    linkedinUrl: pick("linkedinUrl") as string | null,
    pledgeClass: pick("pledgeClass") as string | null,
    gradSemester: pick("gradSemester") as string | null,
    major: pick("major") as string | null,
    status,
    contactPermission,
    currentLocation: primary.currentLocation,
    currentPositionText: primary.currentText,
    pastPositionsText: [...new Set(sorted.map((r) => r.pastText).filter(Boolean))].join("\n") || null,
    sourceTabs: [...new Set(sorted.map((r) => r.ref.tab))],
    sourceRows: sorted.map((r) => r.ref),
    sourceLastUpdate: primary.ref.lastUpdate,
    needsReview: reviewReasons.length > 0,
    reviewReasons,
    experiences,
  };
}

export function normalizeDirectory(tabs: SheetTab[], options: NormalizeOptions = {}): DirectorySnapshot {
  const now = options.now ?? new Date();
  const historicalTab = options.historicalTab ?? defaultHistorical;
  const warnings: string[] = [];
  const rows: RowMember[] = [];
  let rowsRead = 0;
  let rowsSkipped = 0;

  tabs.forEach((tab, i) => {
    if (/^statistics?$/i.test(tab.title.trim())) {
      warnings.push(`Tab "${tab.title}" is a statistics tab, not a list of people; ignored.`);
      return;
    }
    const res = rowsFromTab(tab, i, { now, historicalTab });
    rows.push(...res.rows);
    warnings.push(...res.warnings);
    rowsRead += res.read;
    rowsSkipped += res.skipped;
  });

  // 1. Same email → same person.
  const uf = new UnionFind(rows.length);
  const byEmail = new Map<string, number>();
  rows.forEach((r, i) => {
    for (const e of r.emails) {
      const j = byEmail.get(e);
      if (j === undefined) byEmail.set(e, i);
      else uf.union(i, j);
    }
  });

  // 2. Same name AND same pledge class → same person, unless both sides have different emails.
  const byNameClass = new Map<string, number[]>();
  rows.forEach((r, i) => {
    if (!r.pledgeClass) return;
    const k = `${normName(r.fullName)}|${normName(r.pledgeClass)}`;
    byNameClass.set(k, [...(byNameClass.get(k) ?? []), i]);
  });
  for (const idxs of byNameClass.values()) {
    for (let a = 1; a < idxs.length; a++) {
      const i = idxs[0];
      const j = idxs[a];
      if (uf.find(i) === uf.find(j)) continue;
      const emailsI = new Set(rows.filter((_, k) => uf.find(k) === uf.find(i)).flatMap((r) => r.emails));
      const emailsJ = rows.filter((_, k) => uf.find(k) === uf.find(j)).flatMap((r) => r.emails);
      if (emailsI.size === 0 || emailsJ.length === 0) uf.union(i, j);
      else {
        const reason = "Possible duplicate: same name and pledge class as another row with a different email.";
        rows[i].reviewReasons.push(reason);
        rows[j].reviewReasons.push(reason);
      }
    }
  }

  const groups = new Map<number, RowMember[]>();
  rows.forEach((r, i) => {
    const root = uf.find(i);
    groups.set(root, [...(groups.get(root) ?? []), r]);
  });
  const members = [...groups.values()].map(mergeGroup);

  // Identity keys must be unique; collisions only happen for name+class keys after a flagged conflict.
  const keyCount = new Map<string, number>();
  for (const m of members) {
    const n = (keyCount.get(m.identityKey) ?? 0) + 1;
    keyCount.set(m.identityKey, n);
    if (n > 1) {
      m.identityKey = `${m.identityKey}#${n}`;
      m.needsReview = true;
    }
  }

  // Companies seen in parsed experiences.
  const companyMap = new Map<string, { names: Map<string, number> }>();
  for (const m of members) for (const e of m.experiences) {
    if (!e.companyKey || !e.companyText) continue;
    const entry = companyMap.get(e.companyKey) ?? { names: new Map() };
    entry.names.set(e.companyText, (entry.names.get(e.companyText) ?? 0) + 1);
    companyMap.set(e.companyKey, entry);
  }
  const companies: CompanyRecord[] = [...companyMap.entries()].map(([key, { names }]) => {
    const mostCommon = [...names.entries()].sort((a, b) => b[1] - a[1])[0][0];
    return { key, displayName: companyDisplayName(key, mostCommon), aliases: [...names.keys()].sort() };
  });
  // Point each experience's display name at the company's chosen display name.
  const display = new Map(companies.map((c) => [c.key, c.displayName]));
  for (const m of members) for (const e of m.experiences) if (e.companyKey) e.companyName = display.get(e.companyKey) ?? e.companyName;

  const experiences = members.flatMap((m) => m.experiences);
  return {
    generatedAt: now.toISOString(),
    source: { kind: options.sourceKind ?? "google_sheets", ref: options.sourceRef ?? null },
    members,
    companies,
    warnings,
    stats: {
      rowsRead,
      rowsSkipped,
      members: members.length,
      mergedDuplicates: rows.length - members.length,
      experiences: experiences.length,
      experiencesNeedingReview: experiences.filter((e) => e.needsReview).length,
      membersNeedingReview: members.filter((m) => m.needsReview).length,
    },
  };
}
