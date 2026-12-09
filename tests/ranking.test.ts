import { describe, expect, it } from "vitest";
import { rankJobs } from "@/lib/matching";
import {
  LOCATION_MISS_PENALTY,
  RANKING_WEIGHTS,
  applyNetworkCounts,
  networkScore,
  overallScore,
  sortMatches,
} from "@/lib/ranking";
import { job, match, prefs, profile } from "./helpers";

describe("ranking weights", () => {
  it("are the documented weights and sum to 1", () => {
    expect(RANKING_WEIGHTS).toEqual({ skills: 0.32, interest: 0.16, level: 0.12, ai: 0.2, network: 0.2 });
    const sum = Object.values(RANKING_WEIGHTS).reduce((a, b) => a + b, 0);
    expect(sum).toBeCloseTo(1, 10);
  });
});

describe("networkScore", () => {
  it("is min(1, log(1+n)/log(11)) with diminishing returns", () => {
    expect(networkScore(0)).toBe(0);
    expect(networkScore(-3)).toBe(0);
    expect(networkScore(Number.NaN)).toBe(0);
    expect(networkScore(1)).toBeCloseTo(Math.log(2) / Math.log(11), 10);
    expect(networkScore(10)).toBe(1);
    expect(networkScore(500)).toBe(1);
    expect(networkScore(2) - networkScore(1)).toBeGreaterThan(networkScore(9) - networkScore(8));
  });
});

describe("overallScore", () => {
  const parts = { skills: 1, interest: 1, level: 1, ai: 1, network: 0 };
  it("weights each part", () => {
    expect(overallScore(parts)).toBe(80);
    expect(overallScore({ ...parts, network: 1 })).toBe(100);
    expect(overallScore({ skills: 1, interest: 0, level: 0, ai: 0, network: 0 })).toBe(32);
  });
  it("applies the location penalty and clamps bad input", () => {
    expect(overallScore(parts, false)).toBe(Math.round(80 * LOCATION_MISS_PENALTY));
    expect(overallScore({ skills: 5, interest: -1, level: Number.NaN, ai: 1, network: 1 })).toBe(72);
  });
});

describe("sortMatches (the toggle)", () => {
  const a = match({ id: "a", score: 90, alumniCount: 1 });
  const b = match({ id: "b", score: 70, alumniCount: 12 });
  const c = match({ id: "c", score: 80, alumniCount: 12 });
  const d = match({ id: "d", score: 90, alumniCount: 3 });

  it("Best Overall Match: score, then alumni count, then id", () => {
    expect(sortMatches([a, b, c, d], "overall").map((m) => m.job.id)).toEqual(["d", "a", "c", "b"]);
  });
  it("Most KTP Alumni: alumni count, ties broken by overall score", () => {
    expect(sortMatches([a, b, c, d], "alumni").map((m) => m.job.id)).toEqual(["c", "b", "d", "a"]);
  });
  it("is deterministic for full ties and doesn't mutate its input", () => {
    const x = match({ id: "x" });
    const y = match({ id: "y" });
    const input = [y, x];
    expect(sortMatches(input, "alumni").map((m) => m.job.id)).toEqual(["x", "y"]);
    expect(input.map((m) => m.job.id)).toEqual(["y", "x"]);
  });
  it("switching modes needs nothing but the matches already loaded", () => {
    const list = [a, b, c, d];
    const once = sortMatches(sortMatches(list, "alumni"), "overall");
    expect(once).toEqual(sortMatches(list, "overall"));
  });
});

describe("applyNetworkCounts (alumni data changed)", () => {
  it("recomputes network strength and the overall score", () => {
    const m = match({ id: "m", company: "Acme", breakdown: { skills: 1, interest: 1, level: 1, ai: 1, network: 0 }, score: 80 });
    const [updated] = applyNetworkCounts([m], { Acme: 10 });
    expect(updated.alumniCount).toBe(10);
    expect(updated.breakdown.network).toBe(1);
    expect(updated.score).toBe(100);
    const [unchanged] = applyNetworkCounts([m], { Other: 4 });
    expect(unchanged.alumniCount).toBe(0);
    expect(unchanged.score).toBe(80);
  });
});

describe("rankJobs", () => {
  const judge = async (jobs: { id: string }[]) => new Map(jobs.map((j) => [j.id, { fit: 50, reason: "ok" }]));

  it("never lets alumni presence override eligibility", async () => {
    const jobs = [
      job({ id: "senior", company: "Big Network", level: "senior", title: "Senior Engineer" }),
      job({ id: "fulltime", company: "Big Network", type: "full-time", level: "entry" }),
      job({ id: "step", company: "Big Network", targetYears: ["freshman", "sophomore"] }),
      job({ id: "design", company: "Big Network", category: "UX/UI Design" }),
      job({ id: "ok", company: "No Network" }),
    ];
    const ranked = await rankJobs(profile(), prefs(), jobs, judge, async () => ({ "Big Network": 50 }));
    expect(ranked.map((m) => m.job.id)).toEqual(["ok"]);
  });

  it("network presence raises an eligible role's score", async () => {
    const jobs = [job({ id: "a", company: "Alpha" }), job({ id: "b", company: "Beta" })];
    const ranked = await rankJobs(profile(), prefs(), jobs, judge, async () => ({ Beta: 10 }));
    expect(ranked[0].job.id).toBe("b");
    expect(ranked[0].alumniCount).toBe(10);
    expect(ranked[0].score - ranked[1].score).toBe(20);
  });

  it("reports matched and missing skills", async () => {
    const [m] = await rankJobs(profile({ skills: ["Python"] }), prefs(), [job({ requiredSkills: ["python", "go"] })], judge);
    expect(m.matchedSkills.map((s) => s.toLowerCase())).toContain("python");
    expect(m.missingSkills.map((s) => s.toLowerCase())).toContain("go");
  });
});
