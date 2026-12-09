/**
 * Live job listings from JSearch (RapidAPI), which aggregates public postings (Google for Jobs)
 * and returns each employer's real application link.
 *   Sign up: https://rapidapi.com/letscrape-6bRBa3QguO5/api/jsearch  → set JOB_API_KEY.
 *
 * Only postings with an https application link are kept; expired postings are dropped.
 */
import type { Category, ClassYear, Job, Preferences } from "@/lib/schemas";
import { extractSkills } from "./skills";

const HOST = "jsearch.p.rapidapi.com";
const CACHE_TTL_MS = 60 * 60 * 1000; // listings don't change minute to minute; keep API usage low

const QUERIES: Record<Category, string> = {
  "Software Engineering": "software engineer",
  "Data Science": "data scientist",
  "ML/AI": "machine learning engineer",
  "Product Management": "product manager",
  "UX/UI Design": "product designer",
  Quant: "quantitative researcher",
  Consulting: "technology consultant",
  Cybersecurity: "security engineer",
};

type JSearchJob = {
  job_id?: string;
  employer_name?: string;
  job_title?: string;
  job_city?: string | null;
  job_state?: string | null;
  job_country?: string | null;
  job_is_remote?: boolean;
  job_employment_type?: string | null;
  job_employment_types?: string[] | null;
  job_apply_link?: string | null;
  job_description?: string | null;
  job_highlights?: { Qualifications?: string[] } | null;
  job_posted_at_datetime_utc?: string | null;
  job_offer_expiration_datetime_utc?: string | null;
  job_required_experience?: { no_experience_required?: boolean; required_experience_in_months?: number | null } | null;
};

export function inferLevel(title: string, isIntern: boolean, experienceMonths?: number | null, noExperienceRequired?: boolean): Job["level"] {
  if (isIntern) return "intern";
  if (/\b(senior|sr\.?|staff|principal|lead|manager|director|head|ii|iii|iv|2|3)\b/i.test(title)) return "senior";
  if (/\b(new grad|graduate|entry|junior|jr\.?|associate|university|early career|i)\b/i.test(title)) return "entry";
  if (noExperienceRequired || (typeof experienceMonths === "number" && experienceMonths <= 12)) return "entry";
  return "mid"; // unknown seniority: hidden from students rather than guessed
}

export function inferTargetYears(title: string): ClassYear[] | undefined {
  if (/\b(freshman|sophomore|first[- ]year|second[- ]year|step)\b/i.test(title)) return ["freshman", "sophomore"];
  return undefined;
}

export function mapJSearchJob(raw: JSearchJob, category: Category, now = Date.now()): Job | null {
  const url = raw.job_apply_link ?? "";
  if (!raw.job_id || !raw.job_title || !raw.employer_name || !/^https:\/\//i.test(url)) return null;
  const expiresAt = raw.job_offer_expiration_datetime_utc ?? null;
  if (expiresAt && Date.parse(expiresAt) < now) return null;
  const types = [raw.job_employment_type ?? "", ...(raw.job_employment_types ?? [])].join(" ").toUpperCase();
  const isIntern = types.includes("INTERN") || /\bintern(ship)?\b|co-?op/i.test(raw.job_title);
  const qualifications = (raw.job_highlights?.Qualifications ?? []).join("\n");
  const description = raw.job_description ?? "";
  const required = extractSkills(qualifications || description, 8);
  const nice = extractSkills(description, 12).filter((s) => !required.includes(s)).slice(0, 5);
  const location = [raw.job_city, raw.job_state].filter(Boolean).join(", ") || raw.job_country || "Location not listed";
  return {
    id: `jsearch-${raw.job_id}`,
    title: raw.job_title.trim(),
    company: raw.employer_name.trim(),
    location,
    remote: !!raw.job_is_remote,
    type: isIntern ? "internship" : "full-time",
    category,
    level: inferLevel(
      raw.job_title,
      isIntern,
      raw.job_required_experience?.required_experience_in_months,
      raw.job_required_experience?.no_experience_required,
    ),
    targetYears: inferTargetYears(raw.job_title),
    requiredSkills: required,
    niceToHaveSkills: nice,
    description: description.replace(/\s+/g, " ").slice(0, 400),
    url,
    source: "jsearch",
    freshness: "live",
    postedAt: raw.job_posted_at_datetime_utc ?? null,
    expiresAt,
  };
}

const cache = new Map<string, { at: number; jobs: Job[] }>();

export async function searchJSearch(prefs: Preferences, apiKey: string, fetchImpl: typeof fetch = fetch): Promise<Job[]> {
  const categories: Category[] = prefs.categories.length ? prefs.categories.slice(0, 3) : ["Software Engineering"];
  const employmentTypes = prefs.roleType === "internship" ? "INTERN" : prefs.roleType === "full-time" ? "FULLTIME" : "INTERN,FULLTIME";
  const suffix = prefs.roleType === "internship" ? " intern" : prefs.roleType === "full-time" ? " new grad" : "";
  const where = prefs.location.trim() ? ` in ${prefs.location.trim()}` : "";

  const results = await Promise.all(
    categories.map(async (category) => {
      const query = `${QUERIES[category]}${suffix}${where}`;
      const key = `${query}|${employmentTypes}`;
      const hit = cache.get(key);
      if (hit && Date.now() - hit.at < CACHE_TTL_MS) return hit.jobs;
      const params = new URLSearchParams({ query, page: "1", num_pages: "1", date_posted: "month", employment_types: employmentTypes, country: "us" });
      const res = await fetchImpl(`https://${HOST}/search?${params}`, {
        headers: { "X-RapidAPI-Key": apiKey, "X-RapidAPI-Host": HOST },
        cache: "no-store",
        signal: AbortSignal.timeout(10_000),
      });
      if (!res.ok) throw new Error(`Job API returned HTTP ${res.status}`);
      const body = (await res.json()) as { data?: JSearchJob[] };
      const jobs = (body.data ?? []).flatMap((j) => mapJSearchJob(j, category) ?? []);
      cache.set(key, { at: Date.now(), jobs });
      return jobs;
    }),
  );
  const seen = new Set<string>();
  return results.flat().filter((j) => (seen.has(j.id) ? false : (seen.add(j.id), true)));
}
