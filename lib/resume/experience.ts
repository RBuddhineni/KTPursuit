// Rule-based reader for the experience sections of a resume's plain text.
// Used when no AI key is set, and as a safety net when the AI returns no experience.
import type { Profile } from "@/lib/schemas";

export type Experience = Profile["experiences"][number];

type Kind = "work" | "research" | "leadership" | "project";

const SECTION_KINDS: [RegExp, Kind][] = [
  [/research/, "research"],
  [/project/, "project"],
  [/leadership|activities|involvement|extracurricular|organizations|volunteer|service/, "leadership"],
  [/experience|employment|work history|internships?/, "work"],
];
const STOP_SECTIONS = /^(education|skills?|technical skills|certifications?|awards?|honors?( (and|&) awards)?|relevant coursework|coursework|interests|languages|publications|references|summary|objective|profile|additional( information)?)$/;

const MONTH = "(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\\.?";
const SEASON = "(?:spring|summer|fall|autumn|winter)";
const POINT = `(?:(?:${MONTH}|${SEASON})\\s+)?(?:'\\d{2}|(?:19|20)\\d{2})|\\d{1,2}/(?:\\d{2}|(?:19|20)\\d{2})`;
const END = `(?:${POINT}|present|current|now|ongoing)`;
// "May 2025 – Aug 2025", "Summer 2025", "2024 - Present", "(Sep 2024 to Present)"
const DATE_RE = new RegExp(`\\(?\\b(?:${POINT})(?:\\s*(?:-|–|—|to)\\s*${END})?\\b\\)?`, "i");

// "Chicago, IL", "Ann Arbor, Michigan", "Remote" at the end of a line. Right-aligned locations
// arrive glued to the organization name, so the city is one word unless it starts with a common
// first word of a two-word city name.
const CITY_FIRST = "(?:Ann|San|Santa|Los|Las|New|Grand|Salt|St\\.|Saint|Fort|Palo|El|Kansas|Oklahoma|Long|Jersey|Baton|Des|Mountain|Redwood|Menlo|Sioux|Bowling|Silver|Royal|East|West|North|South)";
const STATE = "(?:[A-Z]{2}|Alabama|Alaska|Arizona|Arkansas|California|Colorado|Connecticut|Delaware|Florida|Georgia|Hawaii|Idaho|Illinois|Indiana|Iowa|Kansas|Kentucky|Louisiana|Maine|Maryland|Massachusetts|Michigan|Minnesota|Mississippi|Missouri|Montana|Nebraska|Nevada|New Hampshire|New Jersey|New Mexico|New York|North Carolina|North Dakota|Ohio|Oklahoma|Oregon|Pennsylvania|Rhode Island|South Carolina|South Dakota|Tennessee|Texas|Utah|Vermont|Virginia|Washington|West Virginia|Wisconsin|Wyoming|Ontario|Canada|India|China|UK|USA)";
const LOCATION_RE = new RegExp(
  `\\s*(?:[|,–—-]\\s*)?(?:[Rr]emote|REMOTE|[Hh]ybrid|(?:${CITY_FIRST}\\s)?[A-Z][a-zA-Z.]+,\\s*${STATE})(?:\\s*\\(?(?:[Rr]emote|[Hh]ybrid)\\)?)?\\s*$`,
);

const TITLE_WORDS = /\b(intern(ship)?|co-?op|engineer(ing)?|developer|analyst|assistant|associate|lead|manager|president|vice president|vp|director|chair|officer|coordinator|consultant|researcher|scientist|designer|specialist|fellow|representative|mentor|tutor|teaching|ta|instructor|founder|co-founder|member|volunteer|treasurer|secretary|head|captain|cashier|barista|server|technician|administrator|architect|strategist|editor|advisor|ambassador|organizer|programmer|contributor|apprentice|trainee|aide|instructional|grader|staff|lifeguard|worker|clerk|operator|leader|delegate|recruiter|writer|swe|sde)\b/i;
const ORG_WORDS = /\b(university|college|school|inc|llc|ltd|corp(oration)?|company|co|lab(oratory)?|institute|club|society|association|foundation|group|center|centre|hospital|bank|technologies|systems|labs|partners|capital|fraternity|sorority|chapter|department|agency|studio|health)\b\.?/i;

/** How much a piece reads like a job title rather than an organization's name. */
function titleScore(s: string) {
  return (TITLE_WORDS.test(s) ? 2 : 0) - (ORG_WORDS.test(s) ? 1 : 0);
}

function pickTitle(bits: string[]): number {
  let best = -1;
  let bestScore = 0;
  bits.forEach((b, i) => {
    const sc = titleScore(b);
    if (sc > bestScore) [best, bestScore] = [i, sc];
  });
  return best;
}
const PRO_TITLE = /\b(intern(ship)?|co-?op|engineer|developer|analyst|research|scientist|consultant|associate|designer|product|full[- ]time)\b/i;

const BULLET_RE = /^\s*(?:[•●▪◦‣∙·*–—-]|\d+[.)])\s+/;

function sectionKind(line: string): Kind | "stop" | null {
  const t = line.trim().replace(/[:\s]+$/, "");
  if (!t || t.length > 40 || /[.,;]$/.test(t) || DATE_RE.test(t)) return null;
  const words = t.split(/\s+/).length;
  const allCaps = t === t.toUpperCase() && /[A-Z]/.test(t);
  const lower = t.toLowerCase().replace(/&/g, "and");
  if (STOP_SECTIONS.test(lower)) return "stop";
  if (!allCaps && words > 4) return null;
  for (const [re, kind] of SECTION_KINDS) if (re.test(lower)) return kind;
  return allCaps && words <= 4 ? "stop" : null;
}

function clean(s: string) {
  return s.replace(/\s+/g, " ").replace(/^[\s|,;:–—-]+|[\s|,;:–—-]+$/g, "").trim();
}

/** Splits a header line into its text and any date range in it. */
function takeDates(line: string): { text: string; dates: string } {
  const m = line.match(DATE_RE);
  if (!m) return { text: line, dates: "" };
  const dates = m[0].replace(/^\(|\)$/g, "").trim();
  return { text: clean(line.replace(m[0], " ")), dates };
}

function stripLocation(s: string) {
  const out = s.replace(LOCATION_RE, "");
  return out.trim().length >= 2 ? clean(out) : clean(s);
}

/** Pick title and company out of the header parts of one entry. */
function titleAndCompany(parts: string[], kind: Kind): { title: string; company: string } {
  const pieces = parts.map(stripLocation).filter(Boolean);
  if (kind === "project") {
    const first = pieces[0] ?? "";
    const name = clean(first.split(/\s+[|–—]\s+|\s+-\s+/)[0]);
    return { title: name, company: "" };
  }
  // Several lines: the one that reads like a job title is the title, the rest the organization.
  if (pieces.length >= 2) {
    const ti = pickTitle(pieces);
    // No clear title: an organization-sounding first line means the title is second.
    const titleIdx = ti >= 0 ? ti : ORG_WORDS.test(pieces[0]) ? 1 : 0;
    return {
      title: pieces[titleIdx],
      company: pieces.filter((_, i) => i !== titleIdx).join(", "),
    };
  }
  const line = pieces[0] ?? "";
  // One line: "Title, Company", "Company | Title", "Title at Company", "Company — Title".
  const at = line.match(/^(.+?)\s+at\s+(.+)$/i);
  if (at && titleScore(at[1]) > 0) return { title: clean(at[1]), company: clean(at[2]) };
  for (const sep of [/\s+\|\s+/, /\s+[–—]\s+/, /\s+-\s+/, /,\s+/]) {
    const bits = line.split(sep).map(clean).filter(Boolean);
    if (bits.length < 2) continue;
    const ti = pickTitle(bits);
    if (ti < 0) continue;
    return { title: bits[ti], company: bits.filter((_, i) => i !== ti).join(", ") };
  }
  return titleScore(line) > 0 ? { title: line, company: "" } : { title: "", company: line };
}

function summarize(lines: string[]) {
  const text = lines.map((l) => clean(l.replace(BULLET_RE, ""))).filter(Boolean);
  const joined = text.map((t) => (/[.!?]$/.test(t) ? t : `${t}.`)).join(" ");
  return joined.length > 400 ? `${joined.slice(0, 397).replace(/\s+\S*$/, "")}...` : joined;
}

/** Looks like a description sentence rather than a title/company/date line. */
function isDescription(line: string) {
  const t = line.trim();
  const words = t.split(/\s+/).length;
  return /[.!?]$/.test(t) && !/\b(inc|co|corp|llc|ltd|jr|sr)\.$/i.test(t) ? words >= 4 : words > 14;
}

type Draft = { kind: Kind; header: string[]; dates: string; body: string[] };

export function parseExperiences(resumeText: string): Experience[] {
  const lines = resumeText.split(/\r?\n/).map((l) => l.replace(/\s+$/, "")).filter((l) => l.trim());
  const drafts: Draft[] = [];
  let kind: Kind | null = null;
  let cur: Draft | null = null;

  const flush = () => {
    if (cur && (cur.header.length || cur.body.length)) drafts.push(cur);
    cur = null;
  };

  for (const raw of lines) {
    const sec = sectionKind(raw);
    if (sec) {
      flush();
      kind = sec === "stop" ? null : sec;
      continue;
    }
    if (!kind) continue;
    const line = raw.trim();

    if (BULLET_RE.test(line)) {
      if (!cur) cur = { kind, header: [], dates: "", body: [] };
      cur.body.push(line);
      continue;
    }
    // A wrapped bullet continues on a line that starts in lower case.
    if (cur?.body.length && /^[a-z(]/.test(line)) {
      cur.body[cur.body.length - 1] += ` ${line}`;
      continue;
    }
    const { text, dates } = takeDates(line);
    if (!dates && isDescription(line)) {
      if (!cur) cur = { kind, header: [], dates: "", body: [] };
      cur.body.push(line);
      continue;
    }
    // A header line. It starts a new entry unless the current one is still collecting its header.
    const collecting = cur && !cur.body.length && cur.header.length < 3 && !(dates && cur.dates);
    if (!collecting) {
      flush();
      cur = { kind, header: [], dates: "", body: [] };
    }
    if (text) cur!.header.push(text);
    if (dates && !cur!.dates) cur!.dates = dates;
  }
  flush();

  return drafts
    .map((d): Experience | null => {
      const parts = d.header.length ? titleAndCompany(d.header, d.kind) : { title: "", company: "" };
      const { company } = parts;
      let { title } = parts;
      const summary = summarize(d.body);
      if (!title && !company) {
        if (!summary) return null;
        // A project written as one sentence: name it by its opening words.
        title = clean(summary.split(/\s+(?:built|using|that|which|with|for)\s+|[.:;]/i)[0]).slice(0, 60);
      }
      return { title, company, dates: d.dates, summary };
    })
    .filter((e): e is Experience => e !== null);
}

/** beginner: no jobs or internships; intermediate: 1–2; advanced: 3 or more. */
export function experienceLevelFrom(experiences: Experience[]): Profile["experienceLevel"] {
  const pro = experiences.filter((e) => PRO_TITLE.test(e.title)).length;
  return pro >= 3 ? "advanced" : pro >= 1 ? "intermediate" : "beginner";
}
