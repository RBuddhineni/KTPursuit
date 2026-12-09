import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import sample from "@/data/sample-recruiting.json";
import { normalizeCompany } from "@/lib/alumni/companies";
import { normalizeDirectory, type SheetTab } from "@/lib/directory/normalize";
import { SnapshotStore } from "@/lib/directory/store";
import { parseRecruitingFile } from "@/lib/recruiting/import";
import { parseRecruiters, parseRoleType, parseSeason, parseStages, normalizeRecruitingRows } from "@/lib/recruiting/parse";

const HEADER = sample.header;
const csvRow = (cells: string[]) => cells.map((c) => `"${c.replace(/"/g, '""')}"`).join(",");
const csv = (rows: string[][]) => [HEADER, ...rows].map(csvRow).join("\n");

describe("recruiter parsing", () => {
  it.each([
    ["Pat Recruiter (pat@example.com)", "Pat Recruiter", "pat@example.com"],
    ["Pat Recruiter, pat@example.com", "Pat Recruiter", "pat@example.com"],
    ["pat@example.com - Pat Recruiter", "Pat Recruiter", "pat@example.com"],
    ["Recruiter: Pat Q. Recruiter <PAT@Example.com>", "Pat Q. Recruiter", "pat@example.com"],
    ["pat@example.com", null, "pat@example.com"],
  ])("%s", (text, name, email) => {
    expect(parseRecruiters(text)).toEqual([expect.objectContaining({ name, email })]);
  });

  it("handles several recruiters and flags personal domains", () => {
    const r = parseRecruiters("Pat (pat@example.com), Sam Hiring sam.hiring@gmail.com");
    expect(r.map((x) => x.email)).toEqual(["pat@example.com", "sam.hiring@gmail.com"]);
    expect(r[1].personalDomain).toBe(true);
  });

  it("returns nothing for names without an email", () => {
    expect(parseRecruiters("Pat from HR")).toEqual([]);
  });
});

describe("role parsing", () => {
  it("reads seasons and role types without inventing them", () => {
    expect(parseSeason("SWE Intern - Summer 2025")).toBe("Summer 2025");
    expect(parseSeason("Summer, 2026 Analyst")).toBe("Summer 2026");
    expect(parseSeason("2026 Summer Intern")).toBe("Summer 2026");
    expect(parseSeason("Software Engineer")).toBeNull();
    expect(parseRoleType("SWE Intern")).toBe("internship");
    expect(parseRoleType("New Grad Software Engineer")).toBe("full-time");
    expect(parseRoleType("Software Engineer")).toBe("unknown");
    expect(parseStages("1. OA\n2. Phone screen\n3. Onsite")).toEqual(["OA", "Phone screen", "Onsite"]);
  });
});

describe("normalizeRecruitingRows", () => {
  const values = [
    HEADER,
    ["10/10/2024 11:45:58", "A Student", "Facebook", "SWE Intern Summer 2025", "OA", "Fine", "Pat Recruiter (pat@example.com)", ""],
    ["10/11/2024 09:00:00", "", "Meta", "", "", "", "", ""],
    ["10/12/2024 09:00:00", "", "Example Robotics", "Ops Intern", "", "", "Ask for Jamie", ""],
    ["", "", "", "", "", "", "", ""],
    ["10/13/2024 09:00:00", "", "", "Analyst", "", "", "", ""],
  ];
  const imp = normalizeRecruitingRows(values, { sourceFormat: "csv", now: new Date("2026-12-09T00:00:00Z") });

  it("imports rows, skipping blanks and rows with no company", () => {
    expect(imp.experiences).toHaveLength(3);
    expect(imp.stats.rowsSkipped).toBe(1);
  });

  it("normalizes companies with the same aliases as the directory", () => {
    expect(new Set(imp.experiences.slice(0, 2).map((e) => e.companyKey))).toEqual(new Set([normalizeCompany("Meta")]));
  });

  it("missing recruiter info is fine; recruiter text without an email is flagged, never guessed", () => {
    const meta = imp.experiences[1];
    expect(meta.recruiters).toEqual([]);
    expect(meta.reviewReasons).toContain("No role given.");
    const robotics = imp.experiences[2];
    expect(robotics.recruiters).toEqual([]);
    expect(robotics.needsReview).toBe(true);
  });

  it("dates recruiter contacts by when they were reported", () => {
    expect(imp.experiences[0].recruiters[0]).toMatchObject({ email: "pat@example.com", sourceDate: "2024-10-10T11:45:58.000Z" });
  });

  it("keeps warnings free of personal data", () => {
    expect(imp.warnings.join(" ")).not.toMatch(/@|Student|Jamie/);
  });
});

describe("parseRecruitingFile", () => {
  it("imports CSV", async () => {
    const bytes = new TextEncoder().encode(csv([["10/10/2024 11:45:58", "", "Stripe", "SWE Intern", "OA", "", "", ""]]));
    const imp = await parseRecruitingFile("responses.csv", bytes);
    expect(imp.sourceFormat).toBe("csv");
    expect(imp.experiences[0].companyKey).toBe(normalizeCompany("Stripe"));
  });

  it("imports the synthetic Sheets PDF printout and marks it for review", async () => {
    const bytes = new Uint8Array(readFileSync(path.join(__dirname, "fixtures/recruiting-table.pdf")));
    const imp = await parseRecruitingFile("responses.pdf", bytes);
    expect(imp.sourceFormat).toBe("pdf");
    expect(imp.experiences).toHaveLength(6);
    expect(imp.warnings[0]).toMatch(/CSV/);
    const byCompany = Object.fromEntries(imp.experiences.map((e) => [e.companyText, e]));
    // These cells are merged into single text runs in the PDF; the extractor must split them.
    expect(byCompany["Example Robotics"].role).toBe("Software Engineering Intern");
    expect(byCompany["Chicago Example Company"].role).toBe("Software Engineer Internship - Summer 2025");
    expect(byCompany["Chicago Example Company"].season).toBe("Summer 2025");
    expect(byCompany["Acme Insurance"].recruiters).toEqual([expect.objectContaining({ name: "Pat Recruiter", email: "pat@example.com" })]);
    expect(byCompany["Chicago Example Company"].recruiters[0]).toMatchObject({ name: "Sam Hiring", email: "sam@example.com" });
    expect(byCompany["Example Bank"].recruiters[0]).toMatchObject({ name: "Riley Recruiter", email: "riley@example.com" });
    expect(byCompany["Acme Insurance"].stages).toEqual(["Questionnaire", "OA", "Virtual Interview", "Offer"]);
    expect(imp.experiences.every((e) => e.needsReview)).toBe(true);
  });

  it("rejects other file types and oversized files", async () => {
    await expect(parseRecruitingFile("x.xlsx", new Uint8Array(10))).rejects.toThrow(/csv/i);
    await expect(parseRecruitingFile("x.csv", new Uint8Array(5 * 1024 * 1024))).rejects.toThrow(/4 MB/);
  });
});

describe("recruiting stays separate from employment", () => {
  it("interview reports never count as KTP connections or employment", async () => {
    const tabs: SheetTab[] = [{ title: "Alumni + Actives", values: [["Name", "Email", "Current School / Company and Role"], ["Ada Example", "ada@example.com", "Engineer at Salesforce"]] }];
    const recruiting = normalizeRecruitingRows(
      [HEADER, ["10/10/2024 11:45:58", "Ada Example", "Stripe", "SWE Intern", "OA", "", "Pat (pat@example.com)", ""]],
      { sourceFormat: "csv" },
    );
    const store = new SnapshotStore(normalizeDirectory(tabs), [recruiting], "local");
    const stripe = normalizeCompany("Stripe");
    const stats = (await store.stats([stripe]))[stripe];
    expect(stats.total).toBe(0);
    expect(stats.insights).toBe(1);
    expect(stats.recruiters).toBe(1);
    expect((await store.connections([stripe]))[stripe]).toEqual([]);
  });

  it("recruiter contacts are never presented as verified", async () => {
    const recruiting = normalizeRecruitingRows(
      [HEADER, ["10/10/2024 11:45:58", "", "Stripe", "SWE Intern", "", "", "Pat (pat@example.com)", ""]],
      { sourceFormat: "csv" },
    );
    const store = new SnapshotStore(normalizeDirectory([]), [recruiting], "local");
    const [contact] = (await store.recruiters([normalizeCompany("Stripe")]))[normalizeCompany("Stripe")];
    expect(contact).toMatchObject({ verificationStatus: "unverified", verifiedAt: null, sourceDate: "2024-10-10T11:45:58.000Z" });
  });
});
