import { describe, expect, it } from "vitest";
import { companyDisplayName, normalizeCompany } from "@/lib/alumni/companies";
import { parseEntry, parseExperienceCell, splitEntries } from "@/lib/directory/parse-entry";

describe("normalizeCompany", () => {
  it.each([
    ["Facebook", "Meta"],
    ["Meta Platforms, Inc.", "Meta"],
    ["Google LLC", "Alphabet"],
    ["JPMorgan", "J.P. Morgan"],
    ["JPMorgan Chase & Co.", "J.P. Morgan"],
    ["Amazon Web Services", "Amazon.com, Inc."],
    ["AWS", "Amazon"],
  ])("%s and %s are the same company", (a, b) => {
    expect(normalizeCompany(a)).toBe(normalizeCompany(b));
    expect(normalizeCompany(a)).not.toBe("");
  });

  it("keeps distinct companies distinct", () => {
    expect(normalizeCompany("Boston Consulting Group")).not.toBe(normalizeCompany("Boston Scientific"));
    expect(normalizeCompany("Apple Inc.")).not.toBe(normalizeCompany("Applied Materials"));
  });

  it("has readable display names", () => {
    expect(companyDisplayName(normalizeCompany("facebook"))).toBe("Meta");
    expect(companyDisplayName(normalizeCompany("jp morgan"))).toMatch(/JPMorgan/);
  });
});

describe("parseEntry (conservative free-text parsing)", () => {
  it("'Role at Company'", () => {
    const e = parseEntry("Senior Architect at Salesforce");
    expect(e.companyKey).toBe(normalizeCompany("Salesforce"));
    expect(e.role).toBe("Senior Architect");
    expect(e.confidence).toBe("high");
  });

  it("'Company - Role'", () => {
    const e = parseEntry("Amazon - Software Engineer");
    expect(e.companyKey).toBe(normalizeCompany("Amazon"));
    expect(e.role).toBe("Software Engineer");
  });

  it("keeps dates as written, never inferring them", () => {
    const e = parseEntry("Software Engineering Intern @ Stripe (Summer 2023)");
    expect(e.periodText).toBe("Summer 2023");
    expect(e.isInternship).toBe(true);
  });

  it("flags ambiguous entries for review instead of guessing", () => {
    const e = parseEntry("Google - Meta");
    expect(e.confidence).toBe("low");
    expect(e.needsReview).toBe(true);
    const vague = parseEntry("freelance stuff");
    expect(vague.companyKey).toBeNull();
    expect(vague.needsReview).toBe(true);
  });

  it("current column → current, past column → past, offers → incoming", () => {
    expect(parseExperienceCell("Senior Architect at Salesforce", "current")[0].category).toBe("current");
    expect(parseExperienceCell("Amazon - Software Engineer", "past")[0].category).toBe("past");
    expect(parseExperienceCell("Incoming SWE at Google", "current")[0].category).toBe("incoming");
  });

  it("drops education entries and splits multi-line cells", () => {
    expect(parseExperienceCell("BS Computer Science, University of Michigan", "current")).toEqual([]);
    expect(splitEntries("Stripe - SWE Intern\nCisco, Security Engineer")).toHaveLength(2);
  });
});
