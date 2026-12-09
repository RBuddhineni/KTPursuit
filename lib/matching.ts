/**
 * KTPursuit matching: eligibility filtering + score parts.
 * =======================================================
 * The weights and the final formula live in lib/ranking.ts (Best Overall Match):
 *   skills 32% · interests 16% · class-year fit 12% · AI assessment 20% · KTP network 20%
 *
 * Before scoring, we FILTER OUT roles that don't make sense for you at all:
 *   - wrong role type (you asked for internships, it's full-time, or vice versa)
 *   - wrong level (current students only see internships; full-time entry-level roles are
 *     for seniors, grad students and new grads; mid/senior roles are never shown)
 *   - programs restricted to other class years (e.g. a freshman/sophomore-only program)
 *   - fields you didn't pick
 * We use class year, never age. Alumni presence can't bring back a filtered-out role.
 *
 * To keep the AI call fast and cheap, only a shortlist goes to the AI, in one request:
 * the top roles by the non-AI parts, plus the eligible roles with the most KTP alumni
 * (so "Most KTP Alumni" mode has well-judged roles to show too).
 */
import { RANKING_WEIGHTS, networkScore, overallScore, weightedScore } from "@/lib/ranking";
import type { Job, Match, Preferences, Profile } from "@/lib/schemas";

const AI_CANDIDATES = 15; // top roles by the non-AI parts that the AI judges
const AI_ALUMNI_CANDIDATES = 5; // plus this many extra eligible roles with the most alumni

// ---------- 1. Skills overlap ----------

// Different spellings of the same skill.
const SKILL_ALIASES: Record<string, string> = {
  js: "javascript",
  ts: "typescript",
  py: "python",
  "c plus plus": "c++",
  cpp: "c++",
  golang: "go",
  ml: "machine learning",
  ai: "machine learning",
  sklearn: "scikit-learn",
  "node": "node.js",
  nodejs: "node.js",
  reactjs: "react",
  "react.js": "react",
  postgres: "sql",
  postgresql: "sql",
  mysql: "sql",
  "amazon web services": "aws",
  "ux research": "user research",
  stats: "statistics",
};

export function normalizeSkill(s: string) {
  const k = s.toLowerCase().trim();
  return SKILL_ALIASES[k] ?? k;
}

/**
 * Required skills count for 80% of the skills score, nice-to-haves for 20%.
 * Returns 0–1 plus the lists shown as chips on each card.
 */
export function skillsOverlap(profileSkills: string[], job: Job) {
  const have = new Set(profileSkills.map(normalizeSkill));
  const matched: string[] = [];
  const missing: string[] = [];
  let req = 0;
  let nice = 0;
  for (const s of job.requiredSkills) {
    if (have.has(normalizeSkill(s))) { req++; matched.push(s); } else missing.push(s);
  }
  for (const s of job.niceToHaveSkills) {
    if (have.has(normalizeSkill(s))) { nice++; matched.push(s); }
  }
  // A listing with no skills at all (some live postings) gets a neutral score, not a perfect one.
  if (!job.requiredSkills.length && !job.niceToHaveSkills.length) return { score: 0.5, matched, missing };
  const reqScore = job.requiredSkills.length ? req / job.requiredSkills.length : 1;
  const niceScore = job.niceToHaveSkills.length ? nice / job.niceToHaveSkills.length : 0;
  return { score: 0.8 * reqScore + 0.2 * niceScore, matched, missing };
}

// ---------- 2. Interest / category ----------

/** 1 = a field you picked, 0.6 = matches your "Other" text, 0 = not interested. */
export function interestScore(job: Job, prefs: Preferences) {
  if (prefs.categories.includes(job.category)) return 1;
  const words = prefs.otherInterest.toLowerCase().split(/[\s,]+/).filter((w) => w.length > 2);
  const hay = `${job.title} ${job.description}`.toLowerCase();
  if (words.some((w) => hay.includes(w))) return 0.6;
  // Nothing picked at all: everything is fair game.
  if (prefs.categories.length === 0 && !prefs.otherInterest.trim()) return 0.5;
  return 0;
}

// ---------- 3. Level fit (class year) ----------

/** Returns null if the job should be hidden, else 0–1. */
export function levelScore(job: Job, prefs: Preferences): number | null {
  const year = prefs.classYear;
  const isStudent = year !== "new_grad";

  if (prefs.roleType !== "either" && job.type !== prefs.roleType) return null;
  if (job.level === "mid" || job.level === "senior") return null;
  if (job.level === "intern" && !isStudent) return null; // new grads don't intern
  if (job.level === "entry" && !["senior", "grad", "new_grad"].includes(year)) return null;

  if (job.targetYears) {
    // Program built for specific years: perfect fit if you're one, hidden otherwise.
    return job.targetYears.includes(year) ? 1 : null;
  }
  // Open to all students: juniors+ are the typical intern pool, underclassmen still eligible.
  if (job.level === "intern") return year === "freshman" || year === "sophomore" ? 0.7 : 1;
  return 1;
}

export function locationOk(job: Job, prefs: Preferences) {
  const want = prefs.location.trim().toLowerCase();
  if (!want) return true;
  if (job.remote && prefs.remoteOk) return true;
  return job.location.toLowerCase().includes(want);
}

// ---------- Put it together ----------

type Judge = (jobs: Job[]) => Promise<Map<string, { fit: number; reason: string }>>;
/** Unique KTP alumni per company name. Must come from the real directory store. */
type AlumniCounts = (companies: string[]) => Promise<Record<string, number>>;

// Same weights minus the AI part (normalized), used to pick which roles the AI should judge.
const PRE_AI_WEIGHTS = {
  skills: RANKING_WEIGHTS.skills,
  interest: RANKING_WEIGHTS.interest,
  level: RANKING_WEIGHTS.level,
  network: RANKING_WEIGHTS.network,
};

export async function rankJobs(
  profile: Profile,
  prefs: Preferences,
  jobs: Job[],
  judge: Judge,
  alumniCounts: AlumniCounts = async () => ({}),
): Promise<Match[]> {
  // Step 1: eligibility filter + the parts that don't need AI.
  const eligible = jobs.flatMap((job) => {
    const level = levelScore(job, prefs);
    const interest = interestScore(job, prefs);
    if (level === null || interest === 0) return [];
    return [{ job, level, interest, skills: skillsOverlap(profile.skills, job) }];
  });

  // Step 2: alumni counts for the eligible companies (aggregate numbers only).
  const counts = eligible.length ? await alumniCounts([...new Set(eligible.map((c) => c.job.company))]) : {};
  const scored = eligible.map((c) => {
    const alumniCount = counts[c.job.company] ?? 0;
    const pre = weightedScore(
      { skills: c.skills.score, interest: c.interest, level: c.level, network: networkScore(alumniCount) },
      PRE_AI_WEIGHTS,
    );
    return { ...c, alumniCount, pre };
  });

  // Step 3: shortlist for the AI: best by the non-AI parts, plus the most-alumni roles.
  const byPre = [...scored].sort((a, b) => b.pre - a.pre || a.job.id.localeCompare(b.job.id));
  const shortlist = byPre.slice(0, AI_CANDIDATES);
  const extra = [...scored]
    .filter((c) => c.alumniCount > 0 && !shortlist.includes(c))
    .sort((a, b) => b.alumniCount - a.alumniCount || b.pre - a.pre)
    .slice(0, AI_ALUMNI_CANDIDATES);
  const top = [...shortlist, ...extra];
  const fits = await judge(top.map((c) => c.job));

  // Step 4: combine.
  return top
    .map(({ job, level, interest, skills, alumniCount }) => {
      const fit = fits.get(job.id);
      const ai = (fit?.fit ?? 50) / 100;
      const breakdown = { skills: skills.score, interest, level, ai, network: networkScore(alumniCount) };
      const ok = locationOk(job, prefs);
      return {
        job,
        score: overallScore(breakdown, ok),
        breakdown,
        alumniCount,
        locationOk: ok,
        matchedSkills: skills.matched,
        missingSkills: skills.missing,
        reason: fit?.reason ?? "",
      };
    })
    .sort((a, b) => b.score - a.score || a.job.id.localeCompare(b.job.id));
}
