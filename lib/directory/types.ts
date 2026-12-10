// Shapes shared by the directory importer, the stores and the API.
// "Snapshot" = the normalized result of one import, before it's written anywhere.

export type MemberStatus = "alumni" | "active" | "unknown";
export type ContactPermission = "yes" | "no" | "unknown";
/** current = reported current position; past = reported past position; incoming = accepted offer / starting soon. */
export type EmploymentCategory = "current" | "past" | "incoming";
export type Confidence = "high" | "medium" | "low";

export type SourceRef = {
  tab: string;
  row: number; // 1-based sheet row
  lastUpdate: string | null;
  /** The original cells (header → text), minus columns we deliberately never store (phone numbers). */
  raw: Record<string, string>;
};

export type ExperienceRecord = {
  /** Stable per member: changes only if the source text changes. */
  fingerprint: string;
  sourceField: "current" | "past";
  rawText: string;
  companyText: string | null;
  /** Canonical key; null when we couldn't identify the company confidently. */
  companyKey: string | null;
  companyName: string | null;
  role: string | null;
  category: EmploymentCategory;
  isInternship: boolean;
  /** Dates exactly as written ("Summer 2023"). Never parsed into real dates. */
  periodText: string | null;
  confidence: Confidence;
  needsReview: boolean;
  reviewReason: string | null;
};

export type MemberRecord = {
  identityKey: string;
  fullName: string;
  email: string | null;
  linkedinUrl: string | null;
  pledgeClass: string | null;
  gradSemester: string | null;
  major: string | null;
  status: MemberStatus;
  contactPermission: ContactPermission;
  currentLocation: string | null;
  currentPositionText: string | null;
  pastPositionsText: string | null;
  sourceTabs: string[];
  sourceRows: SourceRef[];
  sourceLastUpdate: string | null;
  needsReview: boolean;
  reviewReasons: string[];
  experiences: ExperienceRecord[];
};

export type CompanyRecord = { key: string; displayName: string; aliases: string[] };

export type DirectorySnapshot = {
  generatedAt: string;
  source: { kind: "google_sheets" | "csv" | "sample"; ref: string | null };
  members: MemberRecord[];
  companies: CompanyRecord[];
  warnings: string[];
  stats: {
    rowsRead: number;
    rowsSkipped: number;
    members: number;
    mergedDuplicates: number;
    experiences: number;
    experiencesNeedingReview: number;
    membersNeedingReview: number;
  };
};

// ---------- Recruiting experiences (kept separate from employment) ----------

export type RecruiterContactRecord = {
  companyKey: string;
  companyName: string;
  name: string | null;
  email: string;
  sourceDate: string | null; // ISO; when a member reported it
};

export type RecruitingExperienceRecord = {
  sourceKey: string;
  submittedAt: string | null; // ISO
  submittedAtText: string | null;
  submitterName: string | null;
  companyKey: string;
  companyName: string;
  companyText: string;
  role: string | null;
  roleType: "internship" | "full-time" | "unknown";
  season: string | null;
  stages: string[];
  stagesText: string | null;
  details: string | null;
  additionalInfo: string | null;
  recruiterText: string | null;
  sourceFormat: "csv" | "pdf" | "google_sheets";
  needsReview: boolean;
  reviewReasons: string[];
  recruiters: RecruiterContactRecord[];
};

export type RecruitingImport = {
  generatedAt: string;
  sourceFormat: "csv" | "pdf" | "google_sheets";
  sourceRef: string | null;
  experiences: RecruitingExperienceRecord[];
  warnings: string[];
  stats: { rowsRead: number; rowsSkipped: number; experiences: number; recruiters: number; needingReview: number };
};

// ---------- What the stores return to the API ----------

export type CompanyStats = {
  /** Unique people (alumni + active members) with any reported experience at the company. */
  total: number;
  /** Unique people with a reported current position there. */
  current: number;
  /** Unique people with only past positions there. */
  historical: number;
  alumni: number;
  actives: number;
  insights: number;
  recruiters: number;
};

export const EMPTY_STATS: CompanyStats = {
  total: 0, current: 0, historical: 0, alumni: 0, actives: 0, insights: 0, recruiters: 0,
};

/** A person as shown in "KTP Connections". Contact fields are already filtered by permission. */
export type Connection = {
  id: string;
  name: string;
  pledgeClass: string | null;
  status: MemberStatus;
  contactPermission: ContactPermission;
  linkedinUrl: string | null;
  email: string | null;
  roles: {
    role: string | null;
    companyName: string;
    category: EmploymentCategory;
    isInternship: boolean;
    periodText: string | null;
    needsReview: boolean;
  }[];
};

export type InterviewInsight = {
  id: string;
  role: string | null;
  roleType: "internship" | "full-time" | "unknown";
  season: string | null;
  stages: string[];
  details: string | null;
  additionalInfo: string | null;
  submittedAt: string | null;
  submitterName: string | null;
  sourceFormat: "csv" | "pdf" | "google_sheets";
};

export type RecruiterContact = {
  id: string;
  name: string | null;
  email: string;
  sourceDate: string | null;
  verificationStatus: "unverified" | "verified" | "outdated";
  verifiedAt: string | null;
};

export type DirectoryInfo = {
  source: "supabase" | "local" | "sample" | "unconfigured";
  /** Changes whenever a new directory import lands. Used to detect stale counts. */
  version: string | null;
  syncedAt: string | null;
  demo: boolean;
};

// ---------- /api/alumni response (safe to import from client components) ----------

export type AccessInfo = {
  level: "none" | "member" | "admin";
  /** "open" = DIRECTORY_ACCESS=open; the host app is responsible for limiting who can reach it. */
  method: "supabase" | "passcode" | "open" | null;
  email: string | null;
  reason: "not_in_directory" | "unverified_email" | "auth_error" | null;
};

export type CompanyNetwork = {
  key: string;
  stats: CompanyStats;
  /** Only for signed-in members. */
  connections?: Connection[];
  /** People counted in stats.total but not listed (asked not to be contacted). */
  hiddenCount?: number;
  insights?: InterviewInsight[];
  recruiters?: RecruiterContact[];
};

export type NetworkResponse = {
  access: AccessInfo;
  auth: { supabase: boolean; passcode: boolean };
  directory: DirectoryInfo;
  /** Keyed by the company name exactly as the job listing spells it. */
  companies: Record<string, CompanyNetwork>;
};
