import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { extractProfile } from "@/lib/ai/client";
import { experienceLevelFrom, parseExperiences } from "@/lib/resume/experience";
import { extractResumeText } from "@/lib/resume/extract";

const pdf = (name: string) =>
  extractResumeText(new File([readFileSync(path.join(__dirname, "fixtures", name))], name, { type: "application/pdf" }));
const brief = (text: string) => parseExperiences(text).map(({ title, company, dates }) => ({ title, company, dates }));

describe("reading experience from resume PDFs", () => {
  it("keeps right-aligned dates and locations apart from names", async () => {
    const text = await pdf("resume-layout.pdf");
    expect(text).toContain("Example Analytics Co. | Chicago, IL");
    expect(text).toContain("Data Science Intern | May 2025 – Aug 2025");
  });

  it("reads a layout with organization and location on one line, title and dates on the next", async () => {
    const exps = parseExperiences(await pdf("resume-layout.pdf"));
    expect(exps.map(({ title, company, dates }) => ({ title, company, dates }))).toEqual([
      { title: "Data Science Intern", company: "Example Analytics Co.", dates: "May 2025 – Aug 2025" },
      { title: "Undergraduate Research Assistant", company: "Michigan Example Lab", dates: "Sep 2024 – Present" },
      { title: "Shift Lead", company: "Sample Coffee Shop", dates: "Jun 2023 – Apr 2024" },
      { title: "VP of Professional Development", company: "Kappa Theta Pi, Professional Technology Fraternity", dates: "Jan 2024 – Present" },
      { title: "Course Review Dashboard", company: "", dates: "Winter 2025" },
    ]);
    expect(exps[0].summary).toContain("churn model");
    expect(exps[0].summary).toContain("5 hours a week");
    expect(exps.some((e) => /Chicago|Ann Arbor/.test(e.company))).toBe(false);
  });

  it("reads a two-column (sidebar) resume without mixing the columns", async () => {
    const text = await pdf("resume-two-column.pdf");
    expect(text).toMatch(/Firmware Engineering Intern\nExample Devices Inc\. \| May 2025/);
    expect(brief(text)).toEqual([
      { title: "Firmware Engineering Intern", company: "Example Devices Inc.", dates: "May 2025 – Aug 2025" },
      { title: "Instructional Aide, EECS 270", company: "University of Michigan", dates: "Jan 2025 – Present" },
      { title: "Line-Following Robot", company: "", dates: "Fall 2024" },
    ]);
  });

  it("reads one-line 'Title, Company (dates)' entries with plain-sentence descriptions", async () => {
    const exps = parseExperiences(await pdf("resume.pdf"));
    expect(exps.slice(0, 2)).toEqual([
      { title: "Software Engineering Intern", company: "Example Corp", dates: "Summer 2025", summary: "Built REST APIs in Python and deployed services on AWS with Docker." },
      { title: "Research Assistant", company: "Michigan Data Lab", dates: "2024 - Present", summary: "Analyzed datasets with Pandas and SQL." },
    ]);
  });

  it("fills in experience in mock mode instead of leaving it empty", async () => {
    const p = await extractProfile(await pdf("resume-layout.pdf"));
    expect(p.experiences).toHaveLength(5);
    expect(p.experienceLevel).toBe("intermediate");
    expect(p.major).toBe("Data Science");
  });
});

describe("reading experience from plain text (e.g. DOCX)", () => {
  it("handles pipes, 'at', dashes and title-first or company-first order", () => {
    const text = [
      "Alex Placeholder",
      "Professional Experience",
      "Example Bank | Software Engineer Intern | June 2024 - August 2024",
      "- Built a fraud dashboard in React and TypeScript",
      "  used by 40 analysts.",
      "Product Analyst at Sample Startup, Summer 2023",
      "- Ran A/B tests that lifted signups 8%.",
      "Example Hospital — Volunteer — 2022 – 2023",
      "Campus Involvement",
      "Treasurer, Example Club            Sept. 2023 – Present",
      "* Managed a $20,000 budget.",
      "Education",
      "University of Michigan, B.S. Information, 2026",
    ].join("\n");
    expect(brief(text)).toEqual([
      { title: "Software Engineer Intern", company: "Example Bank", dates: "June 2024 - August 2024" },
      { title: "Product Analyst", company: "Sample Startup", dates: "Summer 2023" },
      { title: "Volunteer", company: "Example Hospital", dates: "2022 – 2023" },
      { title: "Treasurer", company: "Example Club", dates: "Sept. 2023 – Present" },
    ]);
    expect(parseExperiences(text)[0].summary).toBe("Built a fraud dashboard in React and TypeScript used by 40 analysts.");
  });

  it("keeps two roles at the same organization as separate entries", () => {
    const text = [
      "EXPERIENCE",
      "Example Corp | Detroit, MI",
      "Software Engineer | Jan 2025 – Present",
      "• Own the billing service.",
      "Software Engineering Intern | May 2024 – Aug 2024",
      "• Built internal tools.",
    ].join("\n");
    const exps = brief(text);
    expect(exps).toHaveLength(2);
    expect(exps[0]).toEqual({ title: "Software Engineer", company: "Example Corp", dates: "Jan 2025 – Present" });
    expect(exps[1].title).toBe("Software Engineering Intern");
  });

  it("ignores education, skills and resumes with no experience section", () => {
    expect(parseExperiences("Jamie Doe\nEDUCATION\nUniversity of Michigan, 2027\nSKILLS\nPython, SQL")).toEqual([]);
  });

  it("sets the experience level from internships and jobs only", () => {
    const e = (title: string) => ({ title, company: "X", dates: "", summary: "" });
    expect(experienceLevelFrom([])).toBe("beginner");
    expect(experienceLevelFrom([e("Treasurer"), e("Course Planner")])).toBe("beginner");
    expect(experienceLevelFrom([e("Data Science Intern")])).toBe("intermediate");
    expect(experienceLevelFrom([e("SWE Intern"), e("Research Assistant"), e("Software Engineer")])).toBe("advanced");
  });
});
