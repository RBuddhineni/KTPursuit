/**
 * Ordering of "KTP Connections" for one job (pure; runs in the browser):
 *   1. Current employees in similar roles
 *   2. Current employees in other roles
 *   3. Former employees with relevant experience
 *   4. Former interns
 *   5. Other historical connections (other past roles, incoming offers)
 * Within a tier, people who said yes to being contacted come first, then by name.
 */
import type { Category, Job } from "@/lib/schemas";
import type { Connection } from "./types";

type Family = "swe" | "data" | "ml" | "pm" | "design" | "quant" | "consulting" | "security" | "hardware" | "finance";

const FAMILIES: [Family, RegExp][] = [
  ["swe", /\b(software|swe|sde|developer|engineer(ing)?|backend|frontend|full[- ]?stack|devops|sre|mobile|ios|android|web)\b/i],
  ["data", /\b(data|analytics|analyst|bi|insights)\b/i],
  ["ml", /\b(machine learning|ml|ai|deep learning|research scientist|applied scientist|nlp)\b/i],
  ["pm", /\b(product manager|pm|apm|tpm|program manager|product owner|product)\b/i],
  ["design", /\b(design(er)?|ux|ui|user research|researcher)\b/i],
  ["quant", /\b(quant|quantitative|trader|trading)\b/i],
  ["consulting", /\b(consult(ant|ing)?|strategy|advisory)\b/i],
  ["security", /\b(security|cyber|infosec|penetration)\b/i],
  ["hardware", /\b(hardware|embedded|electrical|firmware|silicon)\b/i],
  ["finance", /\b(finance|banking|investment|equity)\b/i],
];

const CATEGORY_FAMILY: Record<Category, Family[]> = {
  "Software Engineering": ["swe"],
  "Data Science": ["data", "ml"],
  "ML/AI": ["ml", "data"],
  "Product Management": ["pm"],
  "UX/UI Design": ["design"],
  Quant: ["quant"],
  Consulting: ["consulting"],
  Cybersecurity: ["security"],
};

export function roleFamilies(text: string | null | undefined): Set<Family> {
  const out = new Set<Family>();
  if (!text) return out;
  for (const [f, re] of FAMILIES) if (re.test(text)) out.add(f);
  return out;
}

export function isSimilarRole(role: string | null, job: Pick<Job, "title" | "category">): boolean {
  const mine = roleFamilies(role);
  if (!mine.size) return false;
  const theirs = new Set([...roleFamilies(job.title), ...CATEGORY_FAMILY[job.category]]);
  return [...mine].some((f) => theirs.has(f));
}

export const TIER_LABELS = [
  "Current, similar role",
  "Current, other role",
  "Former, relevant experience",
  "Former intern",
  "Other connection",
] as const;

export function connectionTier(person: Connection, job: Pick<Job, "title" | "category">): number {
  let best = 5;
  for (const r of person.roles) {
    const similar = isSimilarRole(r.role, job);
    let tier: number;
    if (r.category === "current") tier = similar ? 1 : 2;
    else if (r.category === "past" && similar && !r.isInternship) tier = 3;
    else if (r.category === "past" && r.isInternship) tier = 4;
    else tier = 5;
    best = Math.min(best, tier);
  }
  return best;
}

export function orderConnections(people: Connection[], job: Pick<Job, "title" | "category">) {
  return people
    .map((p) => ({ person: p, tier: connectionTier(p, job) }))
    .sort(
      (a, b) =>
        a.tier - b.tier ||
        Number(b.person.contactPermission === "yes") - Number(a.person.contactPermission === "yes") ||
        a.person.name.localeCompare(b.person.name),
    );
}

/** The role to mention in an intro: the one that put the person in their tier. */
export function primaryRole(person: Connection, job: Pick<Job, "title" | "category">) {
  const tier = connectionTier(person, job);
  return (
    person.roles.find((r) => {
      const similar = isSimilarRole(r.role, job);
      if (tier === 1) return r.category === "current" && similar;
      if (tier === 2) return r.category === "current";
      if (tier === 3) return r.category === "past" && similar && !r.isInternship;
      if (tier === 4) return r.category === "past" && r.isInternship;
      return true;
    }) ?? person.roles[0]
  );
}
