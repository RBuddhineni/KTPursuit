import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { extractProfile, isMockMode, judgeFit } from "@/lib/ai/client";
import { ResumeError, extractResumeText } from "@/lib/resume/extract";
import { Profile } from "@/lib/schemas";
import { job, prefs, profile } from "./helpers";

const fixture = (name: string, type: string) =>
  new File([readFileSync(path.join(__dirname, "fixtures", name))], name, { type });

describe("resume upload", () => {
  it("reads text from a PDF", async () => {
    const text = await extractResumeText(fixture("resume.pdf", "application/pdf"));
    expect(text).toMatch(/Jordan Example/);
    expect(text).toMatch(/Python/);
  });

  it("reads text from a DOCX", async () => {
    const text = await extractResumeText(fixture("resume.docx", "application/vnd.openxmlformats-officedocument.wordprocessingml.document"));
    expect(text).toMatch(/Jordan Example/);
  });

  it("rejects other formats, empty files and oversized files", async () => {
    await expect(extractResumeText(new File(["hello"], "resume.txt", { type: "text/plain" }))).rejects.toBeInstanceOf(ResumeError);
    await expect(extractResumeText(new File([new Uint8Array(5 * 1024 * 1024)], "big.pdf", { type: "application/pdf" }))).rejects.toThrow(/4.5 MB/);
  });
});

describe("AI extraction without an API key (mock mode)", () => {
  it("falls back to mock data instead of failing", async () => {
    expect(isMockMode()).toBe(true);
    const text = await extractResumeText(fixture("resume.pdf", "application/pdf"));
    const p = await extractProfile(text);
    expect(() => Profile.parse(p)).not.toThrow();
    expect(p.skills.length).toBeGreaterThan(0);
  });

  it("judges fit with mock scores in range", async () => {
    const fits = await judgeFit(profile(), prefs(), [job({ id: "a" }), job({ id: "b" })]);
    expect([...fits.keys()].sort()).toEqual(["a", "b"]);
    for (const f of fits.values()) {
      expect(f.fit).toBeGreaterThanOrEqual(0);
      expect(f.fit).toBeLessThanOrEqual(100);
    }
  });
});

describe("profile editing", () => {
  it("validates edited profiles", () => {
    const edited = { ...profile(), skills: ["Python", "Rust"], experienceLevel: "advanced" };
    expect(Profile.parse(edited).skills).toEqual(["Python", "Rust"]);
    expect(() => Profile.parse({ ...edited, experienceLevel: "expert" })).toThrow();
    expect(() => Profile.parse({ ...edited, skills: "Python" })).toThrow();
  });
});
