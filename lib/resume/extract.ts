// Turn an uploaded resume into plain text, entirely in memory. Nothing is written to disk.
import { extractText, getDocumentProxy } from "unpdf";
import mammoth from "mammoth";

import { MAX_RESUME_BYTES } from "@/lib/schemas";

const DOCX_MIME = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

export class ResumeError extends Error {}

type Item = { x: number; y: number; w: number; size: number; str: string };

/** Groups items into lines, top to bottom: items whose baselines are close share a line. */
function toLines(items: Item[]): Item[][] {
  const sorted = [...items].sort((a, b) => b.y - a.y || a.x - b.x);
  const lines: Item[][] = [];
  for (const it of sorted) {
    const line = lines.find((l) => Math.abs(l[0].y - it.y) < Math.min(l[0].size, it.size) * 0.45);
    if (line) line.push(it);
    else lines.push([it]);
  }
  return lines.sort((a, b) => b[0].y - a[0].y);
}

/**
 * Finds the x where a second column starts: many lines have text after a wide gap starting at
 * the same x, inside the middle of the page, and no line has text running across that x.
 * Right-aligned dates don't qualify, because they start at different x positions.
 */
function columnSplit(lines: Item[][], width: number): number | null {
  const starts = new Map<number, number>();
  for (const line of lines) {
    const sorted = [...line].sort((a, b) => a.x - b.x);
    for (let i = 1; i < sorted.length; i++) {
      const prev = sorted[i - 1];
      if (sorted[i].x - (prev.x + prev.w) > Math.max(prev.size, sorted[i].size) * 1.8) {
        const key = Math.round(sorted[i].x / 4) * 4;
        starts.set(key, (starts.get(key) ?? 0) + 1);
      }
    }
  }
  let best: [number, number] | null = null;
  for (const [x, n] of starts) {
    const near = n + (starts.get(x - 4) ?? 0) + (starts.get(x + 4) ?? 0);
    if (x > width * 0.2 && x < width * 0.7 && (!best || near > best[1])) best = [x, near];
  }
  if (!best || best[1] < 6 || best[1] < lines.length * 0.25) return null;
  const split = best[0] - 6;
  const crossing = lines.filter((l) => l.some((i) => i.x < split && i.x + i.w > split + 8)).length;
  return crossing <= lines.length * 0.05 ? split : null;
}

/**
 * Rebuilds each line of a PDF from text positions. A wide horizontal gap (a right-aligned
 * date or location, or a tab stop) becomes " | ", so "Example Corp" and "Chicago, IL" stay
 * separate instead of reading as one name. Falls back to plain extraction on any error.
 */
export async function pdfText(bytes: Uint8Array): Promise<string> {
  try {
    const pdf = await getDocumentProxy(bytes.slice());
    const pages: string[] = [];
    for (let p = 1; p <= pdf.numPages; p++) {
      const page = await pdf.getPage(p);
      const width = page.getViewport({ scale: 1 }).width;
      const content = await page.getTextContent();
      const items: Item[] = [];
      for (const raw of content.items) {
        if (!("str" in raw) || !raw.str.trim()) continue;
        const size = Math.abs(raw.transform[3]) || Math.abs(raw.transform[0]) || raw.height || 10;
        items.push({ x: raw.transform[4], y: raw.transform[5], w: raw.width, size, str: raw.str });
      }
      const lines = toLines(items);
      // Two-column layouts (a sidebar): read the left column, then the right.
      const split = columnSplit(lines, width);
      const ordered = split
        ? [...toLines(items.filter((i) => i.x < split)), ...toLines(items.filter((i) => i.x >= split))]
        : lines;
      pages.push(
        ordered
          .map((line) => {
            line.sort((a, b) => a.x - b.x);
            let out = line[0].str;
            for (let i = 1; i < line.length; i++) {
              const prev = line[i - 1];
              const gap = line[i].x - (prev.x + prev.w);
              const size = Math.max(prev.size, line[i].size);
              const joiner = gap > size * 1.8 ? " | " : gap > size * 0.12 || /\s$/.test(out) || /^\s/.test(line[i].str) ? " " : "";
              out += joiner + line[i].str;
            }
            return out.replace(/[ \t]+/g, " ").trim();
          })
          .join("\n"),
      );
    }
    const text = pages.join("\n");
    if (text.trim().length >= 50) return text;
  } catch {
    // fall through to plain extraction
  }
  const result = await extractText(bytes.slice(), { mergePages: true });
  return result.text;
}

export async function extractResumeText(file: File): Promise<string> {
  if (file.size > MAX_RESUME_BYTES) throw new ResumeError("File is larger than 4.5 MB.");
  const name = file.name.toLowerCase();
  const bytes = new Uint8Array(await file.arrayBuffer());

  let text: string;
  if (file.type === "application/pdf" || name.endsWith(".pdf")) {
    text = await pdfText(bytes);
  } else if (file.type === DOCX_MIME || name.endsWith(".docx")) {
    const result = await mammoth.extractRawText({ buffer: Buffer.from(bytes) });
    text = result.value;
  } else {
    throw new ResumeError("Please upload a PDF or DOCX file.");
  }

  text = text.replace(/\s+\n/g, "\n").trim();
  if (text.length < 50) {
    throw new ResumeError("Couldn't read text from that file. Is it a scanned image? Try a text-based PDF.");
  }
  return text;
}
