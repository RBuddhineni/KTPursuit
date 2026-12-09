/**
 * Free-text employment parsing for the directory's "Current School / Company and Role" and
 * "Past Degree Programs & Companies and Roles/Internships" columns.
 *
 * People type these however they like, so this is deliberately conservative:
 *  - "Senior Architect at Salesforce"  → company Salesforce, role Senior Architect (high)
 *  - "Amazon - Software Engineer"      → company Amazon, role Software Engineer (high)
 *  - "Acme Robotics - Software Eng."   → company Acme Robotics (medium: not a company we know)
 *  - "worked on cool stuff"            → no company (low, flagged for review, never counted)
 * The original text is always kept. Dates are kept as written, never turned into real dates.
 */
import { companyDisplayName, findKnownCompany, isKnownCompany, normalizeCompany } from "@/lib/alumni/companies";
import { stableHash } from "./hash";
import type { Confidence, EmploymentCategory, ExperienceRecord } from "./types";

const ROLE_WORDS =
  /\b(intern(ship)?|co-?op|engineer(ing)?|developer|swe|sde|apm|tpm|pm|manager|analyst|scientist|designer|consultant|associate|director|founder|co-?founder|cto|ceo|coo|cfo|vp|vice president|head of|lead|architect|researcher|research|assistant|specialist|strategist|product|software|data|marketing|sales|trader|quant|fellow|advisor|officer|partner|principal|staff|senior|sr|junior|jr|technician|administrator|representative|coordinator|member of technical staff|mts|instructor|ux|ui|devops|sre|programmer|recruiter|operations)\b/i;

// Degree programs and enrollment: these are education, not employment.
const EDU_STRONG =
  /\b(student|students|b\.?s\.?e?|b\.?a|m\.?s|m\.?eng|ph\.?d|mba|masters?|master's|bachelors?|bachelor's|degree|undergrad(uate)?|grad student|minor in|major in|class of)\b/i;
const EDU_PLACE = /\b(university|univ|college|school|institute|academy|umich|u of m)\b/i;

const MONTH = "jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?";
const TERM = `(?:(?:spring|summer|fall|autumn|winter|${MONTH})\\.?\\s*'?\\d{2,4}|(?:19|20)\\d{2}|present|current|now)`;
const PERIOD_RANGE = `${TERM}(?:\\s*(?:-|–|—|to)\\s*${TERM})?`;
const TRAILING_PERIOD = new RegExp(`[\\s,]*\\(?(${PERIOD_RANGE})\\)?\\s*$`, "i");
const HAS_TERM = new RegExp(TERM, "i");

const INCOMING = /\b(incoming|upcoming|future|starting|returning|will be joining|will join|accepted offer)\b/i;
const FORMER = /\b(former(ly)?|previously|ex-)\b/i;
const INTERN = /\b(intern(ship)?s?|co-?op)\b/i;

export type ParsedEntry = Omit<ExperienceRecord, "fingerprint" | "sourceField" | "category"> & {
  kind: "employment" | "education" | "unknown";
  categoryHint: EmploymentCategory | null;
};

const clean = (s: string) =>
  s.replace(/\s+/g, " ").replace(/^[\s,;:|\-–—]+|[\s,;:|\-–—]+$/g, "").trim();

function looksLikeSentence(s: string) {
  return s.length > 60 || s.split(" ").length > 7;
}

function isKnown(text: string) {
  return text.length > 0 && isKnownCompany(normalizeCompany(text));
}

/** Pull dates out of the text so they don't confuse company/role detection. */
function extractPeriod(text: string): { text: string; period: string | null } {
  const periods: string[] = [];
  let t = text.replace(/\(([^)]*)\)/g, (whole, inner: string) => {
    if (!HAS_TERM.test(inner)) return whole;
    // "(SWE Intern, Summer 2023)": keep the role part, pull out the date part.
    const parts = inner.split(",").map((p) => p.trim()).filter(Boolean);
    const dateParts = parts.filter((p) => HAS_TERM.test(p) && !ROLE_WORDS.test(p));
    const rest = parts.filter((p) => !dateParts.includes(p));
    if (dateParts.length) periods.push(dateParts.join(", "));
    else periods.push(inner.trim());
    return rest.length && dateParts.length ? ` (${rest.join(", ")}) ` : " ";
  });
  const m = t.match(TRAILING_PERIOD);
  if (m && m.index !== undefined && m.index > 0) {
    periods.push(m[1].trim());
    t = t.slice(0, m.index);
  }
  return { text: clean(t), period: periods.length ? periods.join("; ") : null };
}

type Split = { company: string; role: string; confidence: Confidence; reason: string | null };

/** "A <sep> B" where we don't know which side is the company. */
function decideSides(a: string, b: string): Split {
  const aKnown = isKnown(a);
  const bKnown = isKnown(b);
  const aRole = ROLE_WORDS.test(a);
  const bRole = ROLE_WORDS.test(b);
  if (aKnown && !bKnown) return { company: a, role: b, confidence: "high", reason: null };
  if (bKnown && !aKnown) return { company: b, role: a, confidence: "high", reason: null };
  if (!aKnown && !bKnown) {
    if (bRole && !aRole) return { company: a, role: b, confidence: "medium", reason: "Company not on the recognized list; check spelling." };
    if (aRole && !bRole) return { company: b, role: a, confidence: "medium", reason: "Company not on the recognized list; check spelling." };
  }
  return { company: "", role: "", confidence: "low", reason: "Couldn't tell which part is the company." };
}

function splitCompanyRole(text: string): Split {
  // 1. "Role at Company" / "Role @ Company"
  const at = text.match(/^(.+?)\s+(?:at|@)\s+(.+)$/i) ?? text.match(/^(.+?)@(.+)$/);
  if (at) {
    const role = clean(at[1]);
    const company = clean(at[2].split(",")[0]);
    if (company) {
      const strong = ROLE_WORDS.test(role) || isKnown(company);
      return {
        company,
        role,
        confidence: strong ? "high" : "medium",
        reason: strong ? null : "Role wording is unusual; check this entry.",
      };
    }
  }
  // 2. "Company - Role", "Company | Role", "Company: Role", "Company, Role" (or reversed)
  const sep = text.match(/^(.+?)\s+(?:-|–|—|\|)\s+(.+)$/) ?? text.match(/^(.+?)\s*[:|,]\s+(.+)$/);
  if (sep) return decideSides(clean(sep[1]), clean(sep[2]));
  // 3. "Company (Role)"
  const paren = text.match(/^(.+?)\s*\(([^)]+)\)\s*$/);
  if (paren && ROLE_WORDS.test(paren[2])) {
    const company = clean(paren[1]);
    return { company, role: clean(paren[2]), confidence: isKnown(company) ? "high" : "medium", reason: isKnown(company) ? null : "Company not on the recognized list; check spelling." };
  }
  // 4. Just a company name we recognize: "Google"
  if (isKnown(text)) return { company: text, role: "", confidence: "medium", reason: null };
  // 5. A recognized company mentioned somewhere: "SWE intern Google"
  const found = findKnownCompany(text);
  if (found) {
    const role = clean(text.replace(found.match, " "));
    return { company: found.match, role, confidence: "medium", reason: "Company was found inside free text; check this entry." };
  }
  return { company: "", role: "", confidence: "low", reason: "No company could be identified." };
}

/** Parse ONE entry (one job / one degree). */
export function parseEntry(rawInput: string): ParsedEntry {
  const raw = rawInput.trim();
  let text = clean(raw.replace(/^\s*(?:[-*•·–]|\d+[.)])\s+/, ""));

  let categoryHint: EmploymentCategory | null = null;
  if (INCOMING.test(text)) {
    categoryHint = "incoming";
    text = clean(text.replace(INCOMING, " "));
  } else if (FORMER.test(text)) {
    categoryHint = "past";
    text = clean(text.replace(FORMER, " "));
  }

  const { text: body, period } = extractPeriod(text);
  const isInternship = INTERN.test(raw);
  const base = {
    rawText: raw,
    periodText: period,
    isInternship,
    categoryHint,
  };

  if (!body) {
    return { ...base, kind: "unknown", companyText: null, companyKey: null, companyName: null, role: null, confidence: "low", needsReview: true, reviewReason: "Entry is empty after removing dates." };
  }

  // Degree programs / enrollment are education, never employment.
  if (EDU_STRONG.test(body) || (EDU_PLACE.test(body) && !ROLE_WORDS.test(body))) {
    return { ...base, kind: "education", companyText: null, companyKey: null, companyName: null, role: null, confidence: "high", needsReview: false, reviewReason: null };
  }

  const split = splitCompanyRole(body);
  if (split.confidence === "low" || !split.company || looksLikeSentence(split.company)) {
    return {
      ...base,
      kind: "unknown",
      companyText: split.company || null,
      companyKey: null,
      companyName: null,
      role: split.role || null,
      confidence: "low",
      needsReview: true,
      reviewReason: split.reason ?? "Company text looks like a sentence; check this entry.",
    };
  }
  const key = normalizeCompany(split.company);
  if (!key) {
    return { ...base, kind: "unknown", companyText: split.company, companyKey: null, companyName: null, role: split.role || null, confidence: "low", needsReview: true, reviewReason: "Company name is empty after cleanup." };
  }
  return {
    ...base,
    kind: "employment",
    companyText: split.company,
    companyKey: key,
    companyName: companyDisplayName(key, split.company),
    role: split.role || null,
    confidence: split.confidence,
    needsReview: split.reason !== null,
    reviewReason: split.reason,
  };
}

/**
 * Split a cell into separate entries. Newlines, semicolons and bullets always separate.
 * Commas only separate when every comma-part is itself a confident entry
 * ("Google, Meta" → two; "Google, Software Engineer" → one).
 */
export function splitEntries(cell: string): string[] {
  const pieces = cell
    .split(/\r?\n|;|•|·|•|\s\|\s(?=.*\s\|\s)/)
    .map((p) => p.replace(/^\s*(?:[-*–]|\d+[.)])\s+/, "").trim())
    .filter(Boolean);
  return pieces.flatMap((piece) => {
    if (!piece.includes(",")) return [piece];
    // Don't split inside parentheses: "Google (Summer 2022, Summer 2023)"
    const parts = piece.split(/,(?![^(]*\))/).map((p) => p.trim()).filter(Boolean);
    if (parts.length < 2) return [piece];
    const parsed = parts.map(parseEntry);
    const allConfident = parsed.every((p) => p.kind !== "unknown" && (p.kind === "education" || p.confidence !== "low"));
    const anyEmployment = parsed.some((p) => p.kind === "employment");
    return allConfident && anyEmployment ? parts : [piece];
  });
}

/** Parse a whole directory cell into experience records (education entries are dropped). */
export function parseExperienceCell(cell: string | null | undefined, field: "current" | "past"): ExperienceRecord[] {
  if (!cell || !cell.trim()) return [];
  const seen = new Set<string>();
  const out: ExperienceRecord[] = [];
  for (const entry of splitEntries(cell)) {
    const p = parseEntry(entry);
    if (p.kind === "education") continue;
    const norm = entry.toLowerCase().replace(/\s+/g, " ").trim();
    if (seen.has(norm)) continue;
    seen.add(norm);
    const category: EmploymentCategory =
      field === "past" ? "past" : p.categoryHint ?? "current";
    out.push({
      fingerprint: stableHash(`${field}|${norm}`),
      sourceField: field,
      rawText: p.rawText,
      companyText: p.companyText,
      companyKey: p.companyKey,
      companyName: p.companyName,
      role: p.role,
      category,
      isInternship: p.isInternship,
      periodText: p.periodText,
      confidence: p.confidence,
      needsReview: p.needsReview,
      reviewReason: p.reviewReason,
    });
  }
  return out;
}
