// All AI prompts live here so they're easy to tweak.
import type { Job, Preferences, Profile } from "@/lib/schemas";

export const PROFILE_SYSTEM = `You extract structured profiles from student resumes for a recruiting tool.
Rules:
- Only use information present in the resume. Use "" for anything missing.
- skills: concrete technical and professional skills (languages, frameworks, tools, methods), normalized to common names (e.g. "JavaScript", "React", "SQL", "Figma"). 5–25 items, no duplicates.
- experiences: read every section that describes what the student has done (Experience, Work Experience, Professional Experience, Research, Leadership, Activities, Involvement, Projects, Teaching, Volunteering) and return one entry per role, in the order the resume lists them.
  - One entry per distinct role. Two roles at the same organization (e.g. a promotion, or intern then part-time) are two entries. Never merge different organizations, and never skip a role because it seems minor (campus jobs, TA, tutoring, club officer, research assistant all count).
  - title: the role or position exactly as written (e.g. "Software Engineering Intern", "VP of Finance", "Undergraduate Research Assistant"). For a project, the project name.
  - company: the employer, lab, club, or organization (e.g. "Ford Motor Company", "Michigan Robotics Lab", "Kappa Theta Pi"). Leave out the city and state. For a personal or class project with no organization, use "".
  - Resumes put title and organization in either order, on one line or two, separated by commas, pipes, dashes, or "at". Use meaning, not position, to tell them apart: a title describes a person's role; a company is a name of an organization. Text extraction can glue a right-aligned location or date onto the end of a line (e.g. "Example Corp Chicago, IL"); strip it out of the name.
  - dates: copy the date range as written (e.g. "May 2025 – Aug 2025", "Summer 2024", "2023 – Present"). "" if none.
  - summary: 1–2 sentences from that role's bullet points: what they built or did, the main tools or skills, and any concrete result or number. Use the resume's own facts; don't invent or inflate.
- experienceLevel: count only internships, co-ops, research positions, and jobs.
  "beginner" (coursework/projects only), "intermediate" (1–2 internships or substantial projects), "advanced" (3 or more internships or full-time experience).
- Never infer or mention age, gender, ethnicity, or other personal characteristics.`;

export function profileUserPrompt(resumeText: string) {
  return `Extract the profile from this resume:\n\n<resume>\n${resumeText}\n</resume>`;
}

export const FIT_SYSTEM = `You are a career advisor for university students. For each job, judge how well the candidate fits it.
- fit: integer 0–100. Consider relevant skills (including transferable ones), past experience, and whether the role suits their class year.
- reason: 1–2 sentences written directly to the student ("Your ..."), specific to their background. No fluff.
Return one entry for every job id given.`;

export function fitUserPrompt(profile: Profile, prefs: Preferences, jobs: Job[]) {
  const candidate = {
    major: profile.major,
    classYear: prefs.classYear,
    experienceLevel: profile.experienceLevel,
    skills: profile.skills,
    experiences: profile.experiences.map((e) => `${e.title} at ${e.company}: ${e.summary}`),
    interests: [...prefs.categories, prefs.otherInterest].filter(Boolean),
  };
  const jobList = jobs.map((j) => ({
    id: j.id,
    title: j.title,
    company: j.company,
    type: j.type,
    requiredSkills: j.requiredSkills,
    niceToHaveSkills: j.niceToHaveSkills,
    description: j.description,
  }));
  return `<candidate>\n${JSON.stringify(candidate, null, 2)}\n</candidate>\n\n<jobs>\n${JSON.stringify(jobList, null, 2)}\n</jobs>`;
}
