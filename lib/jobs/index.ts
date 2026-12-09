// Jobs come from a JobSource. With JOB_API_KEY set, live listings come from JSearch;
// otherwise (or if the provider fails) we fall back to the seeded sample listings, which the
// UI labels as demonstration data and never presents as currently open.
import seed from "@/data/jobs.json";
import { config } from "@/lib/config";
import { Job, type Preferences } from "@/lib/schemas";
import { z } from "zod";
import { searchJSearch } from "./jsearch";

export interface JobSource {
  name: string;
  /** Return candidate jobs. Matching (lib/matching.ts) does the real filtering and ranking. */
  search(prefs: Preferences): Promise<Job[]>;
}

const seededJobs = z
  .array(Job)
  .parse(seed)
  .map((j) => ({ ...j, source: "sample", freshness: "demo" as const }));

export const seedJobSource: JobSource = {
  name: "sample",
  async search() {
    return seededJobs;
  },
};

export const jsearchSource = (apiKey: string, fetchImpl?: typeof fetch): JobSource => ({
  name: "jsearch",
  search: (prefs) => searchJSearch(prefs, apiKey, fetchImpl),
});

/** The configured live source, or null when no job API is set up. */
export function liveJobSource(): JobSource | null {
  const key = config.jobApiKey();
  if (!key) return null;
  if (config.jobApiProvider() === "jsearch") return jsearchSource(key);
  console.warn(`Unknown JOB_API_PROVIDER "${config.jobApiProvider()}"; using sample listings.`);
  return null;
}

export type JobSearchResult = {
  jobs: Job[];
  source: { name: string; live: boolean; notice: string | null };
};

export async function searchJobs(prefs: Preferences, live: JobSource | null = liveJobSource()): Promise<JobSearchResult> {
  if (live) {
    try {
      const jobs = await live.search(prefs);
      if (jobs.length) return { jobs, source: { name: live.name, live: true, notice: null } };
      return {
        jobs: seededJobs,
        source: { name: "sample", live: false, notice: "The job listings service returned no current postings for your filters, so sample listings are shown instead." },
      };
    } catch (err) {
      console.error(`Job source ${live.name} failed; using sample listings`, err);
      return {
        jobs: seededJobs,
        source: { name: "sample", live: false, notice: "The job listings service is unavailable right now, so sample listings are shown instead." },
      };
    }
  }
  return { jobs: seededJobs, source: { name: "sample", live: false, notice: null } };
}

/** @deprecated kept for compatibility; use searchJobs(). */
export const jobSource: JobSource = seedJobSource;
