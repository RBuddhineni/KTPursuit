import { describe, expect, it, vi } from "vitest";
import { inferLevel, mapJSearchJob } from "@/lib/jobs/jsearch";
import { jsearchSource, liveJobSource, searchJobs, type JobSource } from "@/lib/jobs";
import { prefs } from "./helpers";

const NOW = Date.parse("2026-12-09T00:00:00Z");
const raw = {
  job_id: "abc",
  employer_name: "Example Robotics",
  job_title: "Software Engineering Intern",
  job_city: "Ann Arbor",
  job_state: "MI",
  job_employment_type: "INTERN",
  job_apply_link: "https://jobs.example.com/abc",
  job_description: "Build things with Python and React.",
  job_highlights: { Qualifications: ["Experience with Python", "Familiarity with React"] },
  job_posted_at_datetime_utc: "2026-12-01T00:00:00Z",
};

describe("JSearch mapping", () => {
  it("maps a live posting with its real application link", () => {
    const job = mapJSearchJob(raw, "Software Engineering", NOW)!;
    expect(job).toMatchObject({
      id: "jsearch-abc", company: "Example Robotics", location: "Ann Arbor, MI", type: "internship",
      level: "intern", url: "https://jobs.example.com/abc", source: "jsearch", freshness: "live",
    });
    expect(job.requiredSkills.map((s) => s.toLowerCase())).toEqual(expect.arrayContaining(["python", "react"]));
  });

  it("drops expired postings and postings without a secure apply link", () => {
    expect(mapJSearchJob({ ...raw, job_offer_expiration_datetime_utc: "2026-11-01T00:00:00Z" }, "Software Engineering", NOW)).toBeNull();
    expect(mapJSearchJob({ ...raw, job_apply_link: "http://jobs.example.com/abc" }, "Software Engineering", NOW)).toBeNull();
    expect(mapJSearchJob({ ...raw, job_apply_link: null }, "Software Engineering", NOW)).toBeNull();
  });

  it("doesn't guess seniority: unknown roles are 'mid' and so hidden from students", () => {
    expect(inferLevel("Senior Software Engineer", false)).toBe("senior");
    expect(inferLevel("New Grad Software Engineer", false)).toBe("entry");
    expect(inferLevel("Software Engineer", false)).toBe("mid");
    expect(inferLevel("Software Engineer", false, 0)).toBe("entry");
  });
});

describe("searchJobs", () => {
  it("without JOB_API_KEY: sample listings, labeled as demo data", async () => {
    expect(liveJobSource()).toBeNull();
    const res = await searchJobs(prefs(), null);
    expect(res.source).toMatchObject({ name: "sample", live: false });
    expect(res.jobs.length).toBeGreaterThan(0);
    expect(res.jobs.every((j) => j.source === "sample" && j.freshness === "demo")).toBe(true);
  });

  it("uses the live provider when it returns postings", async () => {
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify({ data: [raw] }), { status: 200 })) as unknown as typeof fetch;
    const res = await searchJobs(prefs({ location: "Ann Arbor" }), jsearchSource("test-key", fetchImpl));
    expect(res.source).toMatchObject({ name: "jsearch", live: true });
    expect(res.jobs[0].freshness).toBe("live");
    const [url, init] = (fetchImpl as unknown as { mock: { calls: [string, RequestInit][] } }).mock.calls[0];
    expect(url).toMatch(/^https:\/\/jsearch\.p\.rapidapi\.com\/search\?/);
    expect((init.headers as Record<string, string>)["X-RapidAPI-Key"]).toBe("test-key");
  });

  it("falls back to sample listings, with a notice, when the provider fails", async () => {
    const failing: JobSource = { name: "jsearch", search: async () => { throw new Error("HTTP 500"); } };
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const res = await searchJobs(prefs(), failing);
    spy.mockRestore();
    expect(res.source.live).toBe(false);
    expect(res.source.notice).toMatch(/unavailable/);
    expect(res.jobs.every((j) => j.freshness === "demo")).toBe(true);
  });
});
