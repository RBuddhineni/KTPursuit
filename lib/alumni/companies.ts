// Company name matching: "Google LLC", "Alphabet" and "google" should all be "google".
// Used by the directory importer, the recruiting importer and job matching, so the same
// company always gets the same key no matter where the name came from.

// Maps a normalized name to its canonical key. Add entries as you find new variants.
const ALIASES: Record<string, string> = {
  alphabet: "google",
  "google deepmind": "google",
  deepmind: "google",
  youtube: "google",
  facebook: "meta",
  "meta platforms": "meta",
  instagram: "meta",
  whatsapp: "meta",
  "amazon web services": "amazon",
  aws: "amazon",
  "amazon com": "amazon",
  "amazon robotics": "amazon",
  bcg: "boston consulting group",
  "the boston consulting group": "boston consulting group",
  mckinsey: "mckinsey company",
  bain: "bain company",
  "deloitte consulting": "deloitte",
  "deloitte digital": "deloitte",
  "ernst young": "ey",
  pricewaterhousecoopers: "pwc",
  "jane street capital": "jane street",
  "two sigma investments": "two sigma",
  "capital one financial": "capital one",
  "ford motor company": "ford",
  "ford motor": "ford",
  "general motors": "gm",
  "uber technologies": "uber",
  "cisco systems": "cisco",
  "jp morgan": "jpmorgan chase",
  jpmorgan: "jpmorgan chase",
  "j p morgan": "jpmorgan chase",
  "jp morgan chase": "jpmorgan chase",
  "j p morgan chase": "jpmorgan chase",
  jpmc: "jpmorgan chase",
  "chase bank": "jpmorgan chase",
  "salesforce com": "salesforce",
  msft: "microsoft",
  "nvidia corporation": "nvidia",
  "goldman sachs group": "goldman sachs",
  "morgan stanley co": "morgan stanley",
  "bloomberg lp": "bloomberg",
  "procter gamble": "procter gamble",
  "p g": "procter gamble",
  hubspot: "hubspot",
  "warner bros discovery": "warner bros discovery",
  wbd: "warner bros discovery",
  "cat digital": "caterpillar",
};

// Display names for canonical keys. Anything not listed keeps the spelling it arrived with.
const DISPLAY: Record<string, string> = {
  google: "Google",
  meta: "Meta",
  amazon: "Amazon",
  microsoft: "Microsoft",
  apple: "Apple",
  "jpmorgan chase": "JPMorgan Chase",
  "boston consulting group": "Boston Consulting Group",
  "mckinsey company": "McKinsey & Company",
  "bain company": "Bain & Company",
  deloitte: "Deloitte",
  ey: "EY",
  pwc: "PwC",
  "jane street": "Jane Street",
  "two sigma": "Two Sigma",
  "capital one": "Capital One",
  ford: "Ford",
  gm: "General Motors",
  uber: "Uber",
  cisco: "Cisco",
  salesforce: "Salesforce",
  nvidia: "NVIDIA",
  "goldman sachs": "Goldman Sachs",
  "morgan stanley": "Morgan Stanley",
  bloomberg: "Bloomberg",
  "procter gamble": "Procter & Gamble",
  hubspot: "HubSpot",
  "warner bros discovery": "Warner Bros. Discovery",
  caterpillar: "Caterpillar",
  linkedin: "LinkedIn",
  ibm: "IBM",
};

// Legal suffixes that don't change which company it is.
const SUFFIXES = /\b(inc|llc|l l c|llp|lp|ltd|corp|corporation|co|plc|gmbh|company)$/;

/** Canonical key for a company name. Returns "" for empty input. */
export function normalizeCompany(name: string): string {
  let n = name
    .toLowerCase()
    .replace(/\([^)]*\)/g, " ") // "Caterpillar (Cat Digital)" → "Caterpillar"
    .replace(/&/g, " ")
    .replace(/[^a-z0-9 ]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^the /, "");
  // Check aliases before AND after stripping suffixes ("McKinsey & Company" vs "McKinsey").
  if (ALIASES[n]) return ALIASES[n];
  let prev = "";
  while (prev !== n) {
    prev = n;
    n = n.replace(SUFFIXES, "").trim();
    if (ALIASES[n]) return ALIASES[n];
  }
  return ALIASES[n] ?? n;
}

/** Human-friendly name for a key, falling back to the original spelling. */
export function companyDisplayName(key: string, original?: string): string {
  if (DISPLAY[key]) return DISPLAY[key];
  const o = original?.trim();
  if (o) return o.replace(/\s+/g, " ");
  return key.replace(/\b\w/g, (c) => c.toUpperCase());
}

/**
 * Companies we can recognize inside free text ("SWE intern Google"). Keys are canonical;
 * the regex alternatives are the spellings we look for. Keep it to well-known employers
 * so we don't mistake ordinary words for companies.
 */
const KNOWN: Record<string, string[]> = {
  google: ["google", "alphabet", "youtube", "deepmind"],
  meta: ["meta", "facebook", "instagram", "whatsapp"],
  amazon: ["amazon", "aws"],
  microsoft: ["microsoft"],
  apple: ["apple"],
  netflix: ["netflix"],
  nvidia: ["nvidia"],
  salesforce: ["salesforce"],
  adobe: ["adobe"],
  oracle: ["oracle"],
  ibm: ["ibm"],
  intel: ["intel"],
  linkedin: ["linkedin"],
  uber: ["uber"],
  lyft: ["lyft"],
  airbnb: ["airbnb"],
  stripe: ["stripe"],
  spotify: ["spotify"],
  figma: ["figma"],
  palantir: ["palantir"],
  databricks: ["databricks"],
  snowflake: ["snowflake"],
  cisco: ["cisco"],
  "capital one": ["capital one"],
  "jpmorgan chase": ["jpmorgan", "jp morgan", "j\\.p\\. morgan", "jpmc"],
  "goldman sachs": ["goldman sachs"],
  "morgan stanley": ["morgan stanley"],
  blackrock: ["blackrock"],
  citadel: ["citadel"],
  "jane street": ["jane street"],
  "two sigma": ["two sigma"],
  "hudson river trading": ["hudson river trading", "hrt"],
  optiver: ["optiver"],
  "mckinsey company": ["mckinsey"],
  "boston consulting group": ["boston consulting group", "bcg"],
  "bain company": ["bain"],
  deloitte: ["deloitte"],
  accenture: ["accenture"],
  pwc: ["pwc"],
  ey: ["ernst & young", "ey"],
  kpmg: ["kpmg"],
  ford: ["ford"],
  gm: ["general motors", "gm"],
  bloomberg: ["bloomberg"],
  "procter gamble": ["procter & gamble", "p&g"],
  crowdstrike: ["crowdstrike"],
  "palo alto networks": ["palo alto networks"],
  tesla: ["tesla"],
  "epic systems": ["epic systems"],
  hubspot: ["hubspot"],
};

const KNOWN_PATTERNS = Object.entries(KNOWN).map(([key, names]) => ({
  key,
  re: new RegExp(`(?:^|[^a-z0-9&])(${names.join("|")})(?![a-z0-9])`, "i"),
}));

/** True if this key is a company on our recognized list. */
export function isKnownCompany(key: string): boolean {
  return key in KNOWN || key in DISPLAY;
}

/** Find a recognized company mentioned anywhere in the text. */
export function findKnownCompany(text: string): { key: string; match: string } | null {
  for (const { key, re } of KNOWN_PATTERNS) {
    const m = text.match(re);
    if (m) return { key, match: m[1] };
  }
  return null;
}
