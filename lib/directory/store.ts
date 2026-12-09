/**
 * Server-only directory access. Callers ask about specific companies; nothing lists everyone.
 *
 * Where the data comes from (getDirectoryStore):
 *   1. Supabase, when NEXT_PUBLIC_SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY are set (production).
 *   2. DIRECTORY_SOURCE=sample → the fake demo directory (clearly labeled in the UI).
 *   3. Local development only: data/directory.private.json (gitignored, written by the import
 *      scripts with --local), else the fake sample.
 *   4. Otherwise (production without a database): "unconfigured" → no alumni data at all.
 *
 * Permission rules are the same everywhere (and enforced in SQL for Supabase):
 *   - People who said "don't contact" are counted but never listed.
 *   - Email and LinkedIn are returned only for people who said yes to contact.
 *   - Phone numbers don't exist in any store.
 */
import fs from "node:fs";
import path from "node:path";
import sampleDirectory from "@/data/sample-directory.json";
import sampleRecruiting from "@/data/sample-recruiting.json";
import { normalizeCompany } from "@/lib/alumni/companies";
import { config, isProduction, supabaseAdminConfigured } from "@/lib/config";
import { normalizeRecruitingRows } from "@/lib/recruiting/parse";
import { getServiceClient } from "@/lib/supabase/server";
import { stableHash } from "./hash";
import { normalizeDirectory, type SheetTab } from "./normalize";
import {
  EMPTY_STATS,
  type CompanyStats,
  type Connection,
  type DirectoryInfo,
  type DirectorySnapshot,
  type InterviewInsight,
  type RecruiterContact,
  type RecruitingExperienceRecord,
  type RecruitingImport,
} from "./types";

export interface DirectoryStore {
  info(): Promise<DirectoryInfo>;
  stats(keys: string[]): Promise<Record<string, CompanyStats>>;
  connections(keys: string[]): Promise<Record<string, Connection[]>>;
  insights(keys: string[]): Promise<Record<string, InterviewInsight[]>>;
  recruiters(keys: string[]): Promise<Record<string, RecruiterContact[]>>;
  isMember(email: string): Promise<boolean>;
}

const byKey = <T>(keys: string[], make: () => T) => Object.fromEntries(keys.map((k) => [k, make()])) as Record<string, T>;

// ---------- In-memory snapshot (sample data and local development) ----------

/** Merge recruiting imports: later wins, except PDF text never replaces CSV text. */
function mergeRecruiting(imports: RecruitingImport[]): RecruitingExperienceRecord[] {
  const out = new Map<string, RecruitingExperienceRecord>();
  for (const imp of imports) for (const e of imp.experiences) {
    const prev = out.get(e.sourceKey);
    if (prev && prev.sourceFormat !== "pdf" && e.sourceFormat === "pdf") continue;
    out.set(e.sourceKey, e);
  }
  return [...out.values()];
}

export class SnapshotStore implements DirectoryStore {
  private recruiting: RecruitingExperienceRecord[];
  constructor(
    private snapshot: DirectorySnapshot,
    recruiting: RecruitingImport[],
    private kind: "local" | "sample",
  ) {
    this.recruiting = mergeRecruiting(recruiting);
  }

  async info(): Promise<DirectoryInfo> {
    return {
      source: this.kind,
      version: stableHash(`${this.snapshot.generatedAt}|${this.snapshot.members.length}`),
      syncedAt: this.snapshot.generatedAt,
      demo: this.kind === "sample",
    };
  }

  private countable(key: string) {
    return this.snapshot.members.flatMap((m) => {
      const exps = m.experiences.filter((e) => e.companyKey === key && e.confidence !== "low");
      return exps.length ? [{ m, exps }] : [];
    });
  }

  async stats(keys: string[]) {
    const out: Record<string, CompanyStats> = {};
    for (const key of keys) {
      const people = this.countable(key);
      const current = people.filter(({ exps }) => exps.some((e) => e.category === "current")).length;
      out[key] = {
        total: people.length,
        current,
        historical: people.filter(({ exps }) => !exps.some((e) => e.category === "current") && exps.some((e) => e.category === "past")).length,
        alumni: people.filter(({ m }) => m.status === "alumni").length,
        actives: people.filter(({ m }) => m.status === "active").length,
        insights: this.recruiting.filter((r) => r.companyKey === key).length,
        recruiters: new Set(this.recruiting.filter((r) => r.companyKey === key).flatMap((r) => r.recruiters.map((c) => c.email))).size,
      };
    }
    return out;
  }

  async connections(keys: string[]) {
    const out: Record<string, Connection[]> = {};
    for (const key of keys) {
      out[key] = this.countable(key)
        .filter(({ m }) => m.contactPermission !== "no")
        .map(({ m, exps }) => ({
          id: stableHash(m.identityKey),
          name: m.fullName,
          pledgeClass: m.pledgeClass,
          status: m.status,
          contactPermission: m.contactPermission,
          linkedinUrl: m.contactPermission === "yes" ? m.linkedinUrl : null,
          email: m.contactPermission === "yes" ? m.email : null,
          roles: exps.map((e) => ({
            role: e.role,
            companyName: e.companyName ?? key,
            category: e.category,
            isInternship: e.isInternship,
            periodText: e.periodText,
            needsReview: e.needsReview,
          })),
        }))
        .sort((a, b) => a.name.localeCompare(b.name));
    }
    return out;
  }

  async insights(keys: string[]) {
    const out = byKey<InterviewInsight[]>(keys, () => []);
    for (const r of this.recruiting) {
      if (!out[r.companyKey]) continue;
      out[r.companyKey].push({
        id: r.sourceKey, role: r.role, roleType: r.roleType, season: r.season, stages: r.stages,
        details: r.details, additionalInfo: r.additionalInfo, submittedAt: r.submittedAt,
        submitterName: r.submitterName, sourceFormat: r.sourceFormat,
      });
    }
    for (const k of keys) out[k].sort((a, b) => (b.submittedAt ?? "").localeCompare(a.submittedAt ?? ""));
    return out;
  }

  async recruiters(keys: string[]) {
    const out = byKey<RecruiterContact[]>(keys, () => []);
    const seen = new Set<string>();
    const sorted = [...this.recruiting].sort((a, b) => (b.submittedAt ?? "").localeCompare(a.submittedAt ?? ""));
    for (const r of sorted) for (const c of r.recruiters) {
      const id = `${c.companyKey}|${c.email}`;
      if (!out[c.companyKey] || seen.has(id)) continue;
      seen.add(id);
      out[c.companyKey].push({ id: stableHash(id), name: c.name, email: c.email, sourceDate: c.sourceDate, verificationStatus: "unverified", verifiedAt: null });
    }
    return out;
  }

  async isMember(email: string) {
    const e = email.trim().toLowerCase();
    return this.snapshot.members.some((m) => m.email === e || m.identityKey === `email:${e}` || m.sourceRows.some((r) => Object.entries(r.raw).some(([k, v]) => /mail/i.test(k) && !/list/i.test(k) && v.toLowerCase() === e)));
  }
}

// ---------- Supabase (production) ----------

type Rpc = { data: unknown; error: { message: string } | null };

export class SupabaseStore implements DirectoryStore {
  constructor(private client: NonNullable<ReturnType<typeof getServiceClient>>) {}

  private async rpc<T>(fn: string, args: Record<string, unknown> = {}): Promise<T[]> {
    const { data, error } = (await this.client.rpc(fn, args)) as Rpc;
    if (error) throw new Error(`Directory query ${fn} failed: ${error.message}`);
    return (data ?? []) as T[];
  }

  async info(): Promise<DirectoryInfo> {
    const [row] = await this.rpc<{ version: string; synced_at: string }>("directory_info");
    return { source: "supabase", version: row?.version ?? null, syncedAt: row?.synced_at ?? null, demo: false };
  }

  async stats(keys: string[]) {
    const rows = await this.rpc<{ company_key: string } & CompanyStats>("company_network_stats", { p_keys: keys });
    const out = byKey<CompanyStats>(keys, () => ({ ...EMPTY_STATS }));
    for (const r of rows) {
      out[r.company_key] = {
        total: r.total, current: r.current, historical: r.historical, alumni: r.alumni,
        actives: r.actives, insights: r.insights, recruiters: r.recruiters,
      };
    }
    return out;
  }

  async connections(keys: string[]) {
    type Row = {
      company_key: string; member_id: string; full_name: string; pledge_class: string | null;
      member_status: Connection["status"]; contact_permission: Connection["contactPermission"];
      linkedin_url: string | null; email: string | null; role: string | null; company_name: string;
      category: Connection["roles"][number]["category"]; is_internship: boolean; period_text: string | null; needs_review: boolean;
    };
    const rows = await this.rpc<Row>("company_connections", { p_keys: keys });
    const out = byKey<Connection[]>(keys, () => []);
    const index = new Map<string, Connection>();
    for (const r of rows) {
      const id = `${r.company_key}|${r.member_id}`;
      let person = index.get(id);
      if (!person) {
        person = {
          id: r.member_id, name: r.full_name, pledgeClass: r.pledge_class, status: r.member_status,
          contactPermission: r.contact_permission,
          // Defense in depth: SQL already nulls these unless permission is yes.
          linkedinUrl: r.contact_permission === "yes" ? r.linkedin_url : null,
          email: r.contact_permission === "yes" ? r.email : null,
          roles: [],
        };
        index.set(id, person);
        out[r.company_key]?.push(person);
      }
      person.roles.push({
        role: r.role, companyName: r.company_name, category: r.category, isInternship: r.is_internship,
        periodText: r.period_text, needsReview: r.needs_review,
      });
    }
    return out;
  }

  async insights(keys: string[]) {
    type Row = {
      company_key: string; id: string; role: string | null; role_type: InterviewInsight["roleType"];
      season: string | null; stages: string[]; details: string | null; additional_info: string | null;
      submitted_at: string | null; submitter_name: string | null; source_format: InterviewInsight["sourceFormat"];
    };
    const rows = await this.rpc<Row>("company_insights", { p_keys: keys });
    const out = byKey<InterviewInsight[]>(keys, () => []);
    for (const r of rows) out[r.company_key]?.push({
      id: r.id, role: r.role, roleType: r.role_type, season: r.season, stages: r.stages ?? [],
      details: r.details, additionalInfo: r.additional_info, submittedAt: r.submitted_at,
      submitterName: r.submitter_name, sourceFormat: r.source_format,
    });
    return out;
  }

  async recruiters(keys: string[]) {
    type Row = {
      company_key: string; id: string; name: string | null; email: string; source_date: string | null;
      verification_status: RecruiterContact["verificationStatus"]; verified_at: string | null;
    };
    const rows = await this.rpc<Row>("company_recruiters", { p_keys: keys });
    const out = byKey<RecruiterContact[]>(keys, () => []);
    for (const r of rows) out[r.company_key]?.push({
      id: r.id, name: r.name, email: r.email, sourceDate: r.source_date,
      verificationStatus: r.verification_status, verifiedAt: r.verified_at,
    });
    return out;
  }

  async isMember(email: string) {
    const { data, error } = (await this.client.rpc("is_directory_member", { p_email: email })) as Rpc;
    if (error) throw new Error(`Membership check failed: ${error.message}`);
    return data === true;
  }
}

// ---------- No directory configured ----------

export class UnconfiguredStore implements DirectoryStore {
  async info(): Promise<DirectoryInfo> {
    return { source: "unconfigured", version: null, syncedAt: null, demo: false };
  }
  async stats(keys: string[]) { return byKey(keys, () => ({ ...EMPTY_STATS })); }
  async connections(keys: string[]) { return byKey<Connection[]>(keys, () => []); }
  async insights(keys: string[]) { return byKey<InterviewInsight[]>(keys, () => []); }
  async recruiters(keys: string[]) { return byKey<RecruiterContact[]>(keys, () => []); }
  async isMember() { return false; }
}

// ---------- Selection ----------

export const LOCAL_DIRECTORY_FILE = path.join(process.cwd(), "data", "directory.private.json");
export type LocalDirectoryFile = { directory: DirectorySnapshot | null; recruiting: RecruitingImport[] };

let sampleStore: SnapshotStore | null = null;
export function getSampleStore(): SnapshotStore {
  if (!sampleStore) {
    const snapshot = normalizeDirectory(sampleDirectory.tabs as SheetTab[], { sourceKind: "sample", sourceRef: "data/sample-directory.json" });
    const recruiting = normalizeRecruitingRows([sampleRecruiting.header, ...sampleRecruiting.rows], { sourceFormat: "csv", sourceRef: "data/sample-recruiting.json" });
    sampleStore = new SnapshotStore(snapshot, [recruiting], "sample");
  }
  return sampleStore;
}

export function readLocalDirectoryFile(): LocalDirectoryFile | null {
  try {
    return JSON.parse(fs.readFileSync(LOCAL_DIRECTORY_FILE, "utf8")) as LocalDirectoryFile;
  } catch {
    return null;
  }
}

export function getDirectoryStore(): DirectoryStore {
  if (supabaseAdminConfigured()) {
    const client = getServiceClient();
    if (client) return new SupabaseStore(client);
  }
  if (config.directorySource() === "sample") return getSampleStore();
  if (!isProduction()) {
    // Read on every call so a fresh local import shows up without restarting the dev server.
    const local = readLocalDirectoryFile();
    if (local?.directory) return new SnapshotStore(local.directory, local.recruiting ?? [], "local");
    return getSampleStore();
  }
  return new UnconfiguredStore();
}

/** Company names from job listings → canonical keys (deduped), keeping the original names. */
export function keysFor(companies: string[]) {
  const map = new Map<string, string>(); // original name → key
  for (const c of companies) {
    const key = normalizeCompany(c);
    if (key) map.set(c, key);
  }
  return { map, keys: [...new Set(map.values())] };
}
