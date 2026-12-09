/**
 * KTPursuit ranking: weights and sort orders. Pure functions, used on the server (initial
 * ranking) AND in the browser (the Best Overall Match / Most KTP Alumni toggle), so switching
 * modes or refreshing alumni counts never needs another upload or AI call.
 *
 * Best Overall Match
 *   score = 100 × ( 0.32 × skills       share of the job's skills on your resume
 *                 + 0.16 × interest     a field you said you want?
 *                 + 0.12 × level        right for your class year?
 *                 + 0.20 × ai           AI's holistic judgment of resume vs. job
 *                 + 0.20 × network )    KTP alumni at the company, with diminishing returns
 *   network = min(1, log(1 + alumniCount) / log(11))   → 1 alum ≈ 0.29, 3 ≈ 0.58, 10+ = 1
 *   ×0.9 if the job isn't where you want to be and isn't remote-OK.
 *
 * Most KTP Alumni
 *   Sort by unique KTP alumni count (highest first), ties broken by the overall score.
 *
 * Eligibility (role type, class year, level, field) is decided BEFORE ranking in
 * lib/matching.ts; network strength can't bring back a job you're not eligible for.
 */
import type { Match } from "@/lib/schemas";

/** Edit these to rebalance. They're normalized, so they don't have to sum to exactly 1. */
export const RANKING_WEIGHTS = {
  skills: 0.32,
  interest: 0.16,
  level: 0.12,
  ai: 0.2,
  network: 0.2,
} as const;

/** Alumni count at which network strength maxes out: log(1 + n) / log(1 + NETWORK_SATURATION). */
export const NETWORK_SATURATION = 10;
export const LOCATION_MISS_PENALTY = 0.9;

export type ScoreParts = { skills: number; interest: number; level: number; ai: number; network: number };
export type RankingMode = "overall" | "alumni";

export const RANKING_MODES: { id: RankingMode; label: string; description: string }[] = [
  {
    id: "overall",
    label: "Best Overall Match",
    description: "Blends your skills (32%), interests (16%), class-year fit (12%), the AI's assessment (20%) and KTP network strength (20%).",
  },
  {
    id: "alumni",
    label: "Most KTP Alumni",
    description: "Companies where the most KTP members have worked come first. Ties go to the better overall match.",
  },
];

export function networkScore(alumniCount: number): number {
  if (!Number.isFinite(alumniCount) || alumniCount <= 0) return 0;
  return Math.min(1, Math.log(1 + alumniCount) / Math.log(1 + NETWORK_SATURATION));
}

const clamp01 = (n: number) => (Number.isFinite(n) ? Math.max(0, Math.min(1, n)) : 0);

/** Weighted 0–100 score. Pass a subset of weights to compute a partial score (e.g. before AI). */
export function weightedScore(parts: Partial<ScoreParts>, weights: Partial<Record<keyof ScoreParts, number>> = RANKING_WEIGHTS): number {
  let sum = 0;
  let total = 0;
  for (const [k, w] of Object.entries(weights) as [keyof ScoreParts, number][]) {
    if (!w) continue;
    sum += w * clamp01(parts[k] ?? 0);
    total += w;
  }
  return total ? (100 * sum) / total : 0;
}

export function overallScore(parts: ScoreParts, locationOk = true): number {
  let s = weightedScore(parts);
  if (!locationOk) s *= LOCATION_MISS_PENALTY;
  return Math.round(Math.max(0, Math.min(100, s)));
}

/**
 * Recompute network strength and overall scores from fresh alumni counts (keyed by job.company).
 * Companies missing from `counts` keep the count they were ranked with.
 */
export function applyNetworkCounts(matches: Match[], counts: Record<string, number> | null | undefined): Match[] {
  return matches.map((m) => {
    const alumniCount = counts && m.job.company in counts ? counts[m.job.company] : m.alumniCount ?? 0;
    const breakdown = { ...m.breakdown, network: networkScore(alumniCount) };
    return { ...m, alumniCount, breakdown, score: overallScore(breakdown, m.locationOk ?? true) };
  });
}

/** Returns a new, sorted array. Stable: equal items keep a deterministic order (job id). */
export function sortMatches(matches: Match[], mode: RankingMode): Match[] {
  const byId = (a: Match, b: Match) => a.job.id.localeCompare(b.job.id);
  const sorted = [...matches];
  if (mode === "alumni") {
    sorted.sort((a, b) => (b.alumniCount ?? 0) - (a.alumniCount ?? 0) || b.score - a.score || byId(a, b));
  } else {
    sorted.sort((a, b) => b.score - a.score || (b.alumniCount ?? 0) - (a.alumniCount ?? 0) || byId(a, b));
  }
  return sorted;
}
