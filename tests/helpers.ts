import type { Job, Match, Preferences, Profile } from "@/lib/schemas";

export function job(over: Partial<Job> = {}): Job {
  return {
    id: over.id ?? "j1",
    title: "Software Engineering Intern",
    company: "Example Co",
    location: "Ann Arbor, MI",
    remote: false,
    type: "internship",
    category: "Software Engineering",
    level: "intern",
    requiredSkills: ["python", "react"],
    niceToHaveSkills: [],
    description: "",
    url: "https://example.com/apply",
    source: "sample",
    freshness: "demo",
    postedAt: null,
    expiresAt: null,
    ...over,
  };
}

export function match(over: Partial<Match> & { id: string; company?: string }): Match {
  const { id, company, ...rest } = over;
  return {
    job: job({ id, company: company ?? id }),
    score: 50,
    breakdown: { skills: 0.5, interest: 0.5, level: 0.5, ai: 0.5, network: 0 },
    alumniCount: 0,
    locationOk: true,
    matchedSkills: [],
    missingSkills: [],
    reason: "",
    ...rest,
  };
}

export const prefs = (over: Partial<Preferences> = {}): Preferences => ({
  categories: ["Software Engineering"],
  otherInterest: "",
  classYear: "junior",
  roleType: "internship",
  location: "",
  remoteOk: true,
  ...over,
});

export const profile = (over: Partial<Profile> = {}): Profile => ({
  name: "Jordan Example",
  major: "Computer Science",
  school: "University of Michigan",
  gradYear: "2027",
  skills: ["Python", "React"],
  experiences: [],
  experienceLevel: "intermediate",
  ...over,
});
