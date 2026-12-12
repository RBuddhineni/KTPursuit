import { describe, expect, it } from "vitest";
import sample from "@/data/sample-directory.json";
import { normalizeCompany } from "@/lib/alumni/companies";
import {
  classifyGradSemester,
  classifyHeader,
  normalizeDirectory,
  parseContactPermission,
  type SheetTab,
} from "@/lib/directory/normalize";
import { SnapshotStore, getSampleStore } from "@/lib/directory/store";

const NOW = new Date("2026-12-09T00:00:00Z");

const MAIN_HEADER = [
  "Name", "Pledge Class", "Email", "Last Update", "On Email List?", "Phone Number", "Grad Semester",
  "Undergrad Major", "Contact Y/N", "Current School / Company and Role", "Current Location",
  "Past Degree Programs & Companies and Roles/Internships",
];
const OLD_HEADER = ["Name", "Pledge Class", "Email", "Graduation Year", "Major", "Contact?", "Company", "Role", "Past Experience"];

const row = (o: Partial<Record<(typeof MAIN_HEADER)[number], string>>) => MAIN_HEADER.map((h) => o[h] ?? "");

function tabs(): SheetTab[] {
  return [
    {
      title: "Alumni + Actives",
      values: [
        MAIN_HEADER,
        row({ Name: "Ada Example", Email: "ADA@EXAMPLE.COM", "Last Update": "3/1/2026", "On Email List?": "Yes", "Phone Number": "(555) 010-1234", "Grad Semester": "W20", "Contact Y/N": "Y", "Current School / Company and Role": "Senior Architect at Salesforce", "Past Degree Programs & Companies and Roles/Internships": "Amazon - Software Engineer" }),
        row({ Name: "Sam Lee", "Pledge Class": "Alpha", Email: "sam.one@example.com", "Grad Semester": "W21", "Contact Y/N": "N", "Current School / Company and Role": "Software Engineer at Facebook" }),
        row({ Name: "Sam Lee", "Pledge Class": "Beta", Email: "sam.two@example.com", "Grad Semester": "W30", "On Email List?": "Yes", "Current School / Company and Role": "University of Michigan - student", "Past Degree Programs & Companies and Roles/Internships": "SWE Intern at Meta (Summer 2026)" }),
      ],
    },
    {
      title: "Alumni (pre-2022)",
      values: [
        OLD_HEADER,
        ["Ada Example", "", "ada@example.com", "2020", "CS", "N", "Salesforce", "Architect", "Amazon - Software Engineer"],
        ["Old Timer", "Zeta", "old@example.com", "2012", "Math", "Y", "Google", "PM", ""],
      ],
    },
    { title: "Statistics", values: [["Pledge Class", "Count"], ["Alpha", "5"]] },
  ];
}

describe("headers", () => {
  it("recognizes both tab layouts and never maps phone numbers to a stored field", () => {
    expect(classifyHeader("Email")).toBe("email");
    expect(classifyHeader("Contact Y/N")).toBe("contact");
    expect(classifyHeader("Contact?")).toBe("contact");
    expect(classifyHeader("Current Location")).toBe("location");
    expect(classifyHeader("Current School / Company and Role")).toBe("current");
    expect(classifyHeader("On Email List?")).not.toBe("contact");
  });
});

describe("contact permission", () => {
  it("only explicit answers count; anything else stays unknown (private)", () => {
    expect(parseContactPermission("Y")).toBe("yes");
    expect(parseContactPermission("yes")).toBe("yes");
    expect(parseContactPermission("N")).toBe("no");
    expect(parseContactPermission("maybe later")).toBe("unknown");
    expect(parseContactPermission("")).toBe("unknown");
  });
});

describe("member status", () => {
  it("uses the grad semester relative to today", () => {
    expect(classifyGradSemester("W20", NOW)).toBe("alumni");
    expect(classifyGradSemester("W28", NOW)).toBe("active");
    expect(classifyGradSemester(null, NOW)).toBe("unknown");
  });
});

describe("normalizeDirectory", () => {
  const snap = normalizeDirectory(tabs(), { now: NOW, sourceKind: "csv" });
  const byEmail = (e: string) => snap.members.find((m) => m.email === e);

  it("ignores the Statistics tab", () => {
    expect(snap.members.some((m) => m.fullName === "Alpha")).toBe(false);
    expect(snap.members).toHaveLength(4);
  });

  it("dedupes across tabs by email (case-insensitive)", () => {
    const ada = snap.members.filter((m) => m.fullName === "Ada Example");
    expect(ada).toHaveLength(1);
    expect(ada[0].sourceTabs.sort()).toEqual(["Alumni (pre-2022)", "Alumni + Actives"]);
    expect(snap.stats.mergedDuplicates).toBeGreaterThanOrEqual(1);
  });

  it("a row without an email that merged with one that has it isn't flagged as missing an email", () => {
    const old = normalizeDirectory(
      [
        { title: "Alumni + Actives", values: [MAIN_HEADER, row({ Name: "Pat Example", "Pledge Class": "Zeta", Email: "pat@example.com", "Grad Semester": "W15" })] },
        { title: "Alumni (pre-2022)", values: [OLD_HEADER, ["Pat Example", "Zeta", "", "2015", "", "", "", "", ""]] },
      ],
      { now: NOW },
    );
    expect(old.members).toHaveLength(1);
    expect(old.members[0].reviewReasons.join(" ")).not.toMatch(/No email/);
  });

  it("never merges different emails just because names match", () => {
    const sams = snap.members.filter((m) => m.fullName === "Sam Lee");
    expect(sams).toHaveLength(2);
  });

  it("a 'no' anywhere wins for contact permission", () => {
    expect(byEmail("ada@example.com")?.contactPermission).toBe("no");
  });

  it("drops phone numbers entirely, even from the raw source cells", () => {
    expect(JSON.stringify(snap)).not.toContain("555");
  });

  it("does not treat 'On Email List?' as contact permission", () => {
    expect(byEmail("sam.two@example.com")?.contactPermission).toBe("unknown");
  });

  it("classifies current vs historical positions", () => {
    const ada = byEmail("ada@example.com")!;
    const sf = ada.experiences.find((e) => e.companyKey === normalizeCompany("Salesforce"));
    const amzn = ada.experiences.find((e) => e.companyKey === normalizeCompany("Amazon"));
    expect(sf?.category).toBe("current");
    expect(amzn?.category).toBe("past");
    // The historical tab's "current" columns are old news.
    const old = byEmail("old@example.com")!;
    expect(old.status).toBe("alumni");
    expect(old.experiences.every((e) => e.category === "past")).toBe(true);
  });

  it("keeps warnings free of personal data", () => {
    const text = snap.warnings.join(" ");
    expect(text).not.toMatch(/@|Ada|Sam Lee/);
  });
});

describe("SnapshotStore counts and permissions", () => {
  const store = new SnapshotStore(normalizeDirectory(tabs(), { now: NOW, sourceKind: "csv" }), [], "local");
  const meta = normalizeCompany("Meta");
  const sf = normalizeCompany("Salesforce");

  it("counts unique people per company (aliases merged)", async () => {
    const stats = await store.stats([meta, sf]);
    // Sam One (Facebook, current) + Sam Two (Meta intern, past)
    expect(stats[meta].total).toBe(2);
    expect(stats[meta].current).toBe(1);
    expect(stats[meta].historical).toBe(1);
    // Ada appears in both tabs but counts once.
    expect(stats[sf].total).toBe(1);
  });

  it("hides people who said no, and shows email only with an explicit yes", async () => {
    const conns = (await store.connections([meta]))[meta];
    expect(conns.map((c) => c.name)).toEqual(["Sam Lee"]);
    expect(conns[0].contactPermission).toBe("unknown");
    expect(conns[0].email).toBeNull();
    expect(conns[0].linkedinUrl).toBeNull();
    const google = normalizeCompany("Google");
    const yes = (await store.connections([google]))[google];
    expect(yes[0].email).toBe("old@example.com");
  });

  it("phone numbers never reach a connection", async () => {
    const all = await store.connections([meta, sf, normalizeCompany("Google")]);
    expect(JSON.stringify(all)).not.toMatch(/555|phone/i);
  });

  it("recognizes directory members by any of their emails", async () => {
    expect(await store.isMember("ADA@example.com")).toBe(true);
    expect(await store.isMember("stranger@example.com")).toBe(false);
  });
});

describe("sample directory", () => {
  it("is clearly fake data", () => {
    const emails = JSON.stringify(sample).match(/[\w.+-]+@[\w.-]+/g) ?? [];
    expect(emails.length).toBeGreaterThan(0);
    expect(emails.every((e) => /@example\.com$/i.test(e))).toBe(true);
  });
  it("loads as the demo store", async () => {
    const info = await getSampleStore().info();
    expect(info).toMatchObject({ source: "sample", demo: true });
  });
});
