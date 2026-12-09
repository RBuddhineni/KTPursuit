/**
 * Browser smoke test: upload → review → results, the ranking toggle (mouse + keyboard),
 * the demo passcode, the expandable sections, and the mobile layout.
 *
 * Runs against a running app with the FAKE sample directory, e.g.:
 *   npm run build
 *   DIRECTORY_SOURCE=sample CHAPTER_PASSCODE=ktp-e2e npm run start &
 *   npm run test:e2e            (E2E_BASE_URL defaults to http://localhost:3000)
 * Needs Playwright with Chromium: npm i -D playwright && npx playwright install chromium
 * (or a global install: NODE_PATH=$(npm root -g) npm run test:e2e).
 */
import { createRequire } from "node:module";
import path from "node:path";
import type { Page } from "playwright";

// require() (unlike import) also finds a globally installed Playwright via NODE_PATH.
const { chromium, devices } = createRequire(import.meta.url)("playwright") as typeof import("playwright");

const BASE = process.env.E2E_BASE_URL ?? "http://localhost:3000";
const PASSCODE = process.env.E2E_PASSCODE ?? "ktp-e2e";
const SHOTS = process.env.E2E_SCREENSHOTS; // optional folder for screenshots
const resume = path.join(import.meta.dirname, "..", "fixtures", "resume.pdf");

function check(cond: unknown, message: string): asserts cond {
  if (!cond) throw new Error(`✗ ${message}`);
  console.log(`✓ ${message}`);
}

async function toResults(page: Page) {
  await page.goto(`${BASE}/upload`);
  await page.setInputFiles('input[type="file"]', resume);
  await page.getByRole("button", { name: "Software Engineering", exact: true }).click();
  await page.selectOption("#year", "junior");
  await page.selectOption("#type", "internship");
  await page.getByRole("button", { name: "Analyze my resume" }).click();
  await page.waitForURL(/\/review/, { timeout: 30_000 });
  await page.getByRole("button", { name: "Find my matches" }).click();
  await page.waitForURL(/\/results/, { timeout: 30_000 });
  await page.locator("ol > li").first().waitFor({ timeout: 30_000 });
}

const companies = (page: Page) => page.locator("ol > li [data-company]").evaluateAll((els) => els.map((e) => e.getAttribute("data-company")));
const alumniCounts = (page: Page) => page.locator("ol > li [data-alumni-count]").evaluateAll((els) => els.map((e) => Number(e.getAttribute("data-alumni-count"))));

/** Open a card's <details> section (clicking an open one would close it). */
async function open(card: ReturnType<Page["locator"]>, title: string) {
  const details = card.locator("details", { has: card.page().locator("summary", { hasText: title }) });
  if (!(await details.evaluate((d) => (d as HTMLDetailsElement).open))) await details.locator("summary").click();
}

const browser = await chromium.launch();
const errors: string[] = [];
try {
  // ---------- Desktop ----------
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  page.on("pageerror", (e) => errors.push(e.message));
  await toResults(page);
  check(await page.getByText(/sample listing/i).first().isVisible(), "seeded jobs are labeled as sample listings");

  const overall = page.getByRole("radio", { name: /Best Overall Match/ });
  const alumni = page.getByRole("radio", { name: /Most KTP Alumni/ });
  check((await overall.getAttribute("aria-checked")) === "true", "Best Overall Match is the default");
  await page.waitForFunction(() => document.querySelectorAll("ol > li [data-alumni-count]").length > 0);
  const before = await companies(page);

  await alumni.click();
  const counts = await alumniCounts(page);
  check(counts.every((n, i) => i === 0 || counts[i - 1] >= n), "Most KTP Alumni sorts by alumni count");
  check((await alumni.getAttribute("aria-checked")) === "true", "toggle reflects the selected mode");

  await alumni.focus();
  await page.keyboard.press("ArrowLeft");
  check((await overall.getAttribute("aria-checked")) === "true", "arrow keys switch modes");
  check(JSON.stringify(await companies(page)) === JSON.stringify(before), "switching back restores the overall order");

  const card = page.locator("ol > li").first();
  await open(card, "KTP Connections");
  check(await card.getByText(/sign in|unlock/i).first().isVisible(), "connections are locked before signing in");
  if (SHOTS) await page.screenshot({ path: path.join(SHOTS, "desktop-locked.png") });

  await page.getByLabel("Chapter passcode").first().fill(PASSCODE);
  await page.getByRole("button", { name: "Unlock demo" }).first().click();
  await page.getByText(/Unlocked with the development passcode|demo/i).first().waitFor();
  await alumni.click();
  const top = page.locator("ol > li").first();
  await open(top, "KTP Connections");
  await top.getByText(/Potential networking connection/i).first().waitFor({ timeout: 10_000 });
  check(true, "members see potential networking connections");
  check(!(await top.innerText()).match(/\(555\)|555-01/), "no phone numbers shown");
  await open(top, "Recruiting Contacts");
  if (SHOTS) await page.screenshot({ path: path.join(SHOTS, "desktop-unlocked.png"), fullPage: false });

  // ---------- Mobile ----------
  const ctx = await browser.newContext({ ...devices["iPhone 13"] });
  const phone = await ctx.newPage();
  phone.on("pageerror", (e) => errors.push(e.message));
  await toResults(phone);
  const overflow = await phone.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  check(overflow <= 1, `no horizontal scrolling on mobile (overflow ${overflow}px)`);
  const box = await phone.getByRole("radiogroup", { name: "Rank results by" }).boundingBox();
  check(box && box.width <= 390, "toggle fits the phone screen");
  await phone.getByRole("radio", { name: /Most KTP Alumni/ }).tap();
  check((await phone.getByRole("radio", { name: /Most KTP Alumni/ }).getAttribute("aria-checked")) === "true", "toggle works by tap");
  if (SHOTS) await phone.screenshot({ path: path.join(SHOTS, "mobile.png") });

  check(errors.length === 0, `no page errors${errors.length ? `: ${errors.join("; ")}` : ""}`);
} finally {
  await browser.close();
}
