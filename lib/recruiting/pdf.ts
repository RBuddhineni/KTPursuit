/**
 * Best-effort table extraction from a Google Sheets "print to PDF" of the recruiting form
 * responses. Prefer the CSV export (File → Download → CSV): the PDF clips long answers.
 *
 * How it works:
 *  1. Every page repeats the header row. Column starts come from the header items plus
 *     x-positions where several data cells start (Sheets left-aligns text).
 *  2. Text runs that span a column start where no other cell begins are split there (header
 *     row: any column; data rows: only the short name/company/role columns). The PDF reader merges neighboring
 *     cells into one run ("Sample Student A Example Robotics", "Chicago Trading CompanySoftware
 *     Engineer"), so we estimate character positions with Arial/Helvetica glyph widths and cut at
 *     the word boundary (or run-together capital) that lands on the column start.
 *  3. Each response row has a timestamp in column 1, which is the row's vertical center
 *     (Sheets centers cell text vertically). Row boundaries follow from that:
 *     boundary[i] = 2·center[i] − boundary[i−1], seeded by the header height that best
 *     centers each cell's text on its row.
 */
import { getDocumentProxy } from "unpdf";
import { classifyRecruitingHeader } from "./parse";

type Item = { x: number; y: number; w: number; size: number; str: string };

const TIMESTAMP = /^\d{1,2}\/\d{1,2}\/\d{4}/;

// Helvetica/Arial advance widths (1/1000 em) for ASCII 32–126.
const WIDTHS = [
  278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556,
  556, 556, 556, 556, 278, 278, 584, 584, 584, 556, 1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667,
  556, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556, 333, 556,
  556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556, 556, 556, 333, 500, 278, 556, 500, 722,
  500, 500, 500, 334, 260, 334, 584,
];
const glyph = (ch: string) => {
  const c = ch.charCodeAt(0);
  return c >= 32 && c <= 126 ? WIDTHS[c - 32] : 556;
};

/** x-position where each character starts, scaled so the run's total matches its real width. */
function charStarts(it: Item): number[] {
  const cum = [0];
  for (const ch of it.str) cum.push(cum[cum.length - 1] + glyph(ch));
  const total = cum[cum.length - 1] || 1;
  return cum.map((c) => it.x + (it.w * c) / total);
}

/** Split a run at column starts it crosses, if a word boundary lands right on one. */
function splitAtColumns(it: Item, starts: number[], all: Item[]): Item[] {
  // Sheets clips long text at the next filled cell, but the PDF still carries the full string,
  // so a run may pass a column start where another cell begins. That is overflow, not a merge.
  const occupied = (s: number) => all.some((o) => o !== it && Math.abs(o.y - it.y) < 1 && Math.abs(o.x - s) < 3);
  const inside = starts.filter((s) => s > it.x + 1 && s < it.x + it.w - 1 && !occupied(s));
  if (!inside.length) return [it];
  const xs = charStarts(it);
  const tol = Math.max(1.5, it.size * 0.6);
  const cuts: { j: number; x: number }[] = [];
  for (const s of inside) {
    let best: { j: number; d: number } | null = null;
    for (let j = 1; j < it.str.length; j++) {
      const boundary = it.str[j - 1] === " " && it.str[j] !== " "; // merged with a space
      const joined = /[a-z0-9).]/.test(it.str[j - 1]) && /[A-Z]/.test(it.str[j]); // "CompanySoftware"
      if (!boundary && !joined) continue;
      const d = Math.abs(xs[j] - s);
      if (d <= tol && (!best || d < best.d)) best = { j, d };
    }
    if (best && !cuts.some((c) => c.j === best!.j)) cuts.push({ j: best.j, x: s });
  }
  if (!cuts.length) return [it];
  cuts.sort((a, b) => a.j - b.j);
  const out: Item[] = [];
  let from = 0;
  let x = it.x;
  for (const c of cuts) {
    out.push({ ...it, x, w: c.x - x, str: it.str.slice(from, c.j).trimEnd() });
    from = c.j;
    x = c.x;
  }
  out.push({ ...it, x, w: it.x + it.w - x, str: it.str.slice(from) });
  return out.filter((p) => p.str.trim());
}

type PageTable = { headers: string[]; rows: string[][] };

function tablePage(rawItems: Item[]): PageTable | null {
  const ts = rawItems.find((i) => /^timestamp/i.test(i.str.trim()));
  if (!ts) return null;
  const headerY = ts.y;
  const isHeader = (i: Item) => Math.abs(i.y - headerY) < 1;

  // 1. Column starts.
  const headerStarts = rawItems.filter(isHeader).map((i) => i.x).sort((a, b) => a - b);
  const counts = new Map<number, number>();
  for (const i of rawItems) {
    if (i.y >= headerY - 1 || TIMESTAMP.test(i.str.trim())) continue;
    const k = Math.round(i.x * 2) / 2;
    counts.set(k, (counts.get(k) ?? 0) + 1);
  }
  const starts = [...headerStarts];
  const firstDataCol = headerStarts[1] ?? headerStarts[0];
  for (const [x, n] of [...counts.entries()].sort((a, b) => b[1] - a[1])) {
    if (n < 3 || x < firstDataCol - 2) continue;
    if (starts.every((s) => Math.abs(s - x) > 15)) starts.push(x);
  }
  starts.sort((a, b) => a - b);

  // 2. Split merged runs, header included.
  // Long answers overflow into an empty neighbor cell, so data runs are only split at the
  // starts of the short columns (company and role), where overflow is rare.
  const shortStarts = starts.slice(2, 4);
  const items = rawItems.flatMap((i) => splitAtColumns(i, isHeader(i) ? starts : shortStarts, rawItems));
  const colOf = (x: number) => {
    let c = 0;
    for (let i = 0; i < starts.length; i++) if (x >= starts[i] - 2) c = i;
    return c;
  };
  const headers = starts.map(() => "");
  for (const h of items.filter(isHeader).sort((a, b) => a.x - b.x)) {
    const c = colOf(h.x);
    headers[c] = `${headers[c]} ${h.str}`.trim();
  }
  // A header split by our heuristics that doesn't look like a real header gets merged back.
  for (let c = headers.length - 1; c > 0; c--) {
    if (headers[c] && !classifyRecruitingHeader(headers[c]) && classifyRecruitingHeader(`${headers[c - 1]} ${headers[c]}`)) {
      headers[c - 1] = `${headers[c - 1]} ${headers[c]}`;
      headers.splice(c, 1);
      starts.splice(c, 1);
    }
  }

  // 3. Rows.
  const data = items.filter((i) => i.y < headerY - 1);
  const anchors = data.filter((i) => colOf(i.x) === 0 && TIMESTAMP.test(i.str.trim())).sort((a, b) => b.y - a.y);
  if (!anchors.length) return { headers, rows: [] };
  const centers = anchors.map((a) => a.y);
  const lines = data.filter((i) => !anchors.includes(i));

  const boundariesFor = (headerHeight: number) => {
    const b: number[] = [headerY - headerHeight / 2];
    let invalid = 0;
    for (let i = 0; i < centers.length; i++) {
      let next = 2 * centers[i] - b[i];
      const lowerLimit = i + 1 < centers.length ? centers[i + 1] : -Infinity;
      if (next >= centers[i] || next <= lowerLimit) {
        invalid++;
        next = i + 1 < centers.length ? (centers[i] + centers[i + 1]) / 2 : centers[i] - (b[i] - centers[i]);
      }
      b.push(next);
    }
    return { b, invalid };
  };
  const rowOf = (y: number, b: number[]) => {
    for (let i = 0; i < centers.length; i++) if (y <= b[i] + 0.01 && y > b[i + 1] - 0.01) return i;
    return -1;
  };
  const cost = (headerHeight: number) => {
    const { b, invalid } = boundariesFor(headerHeight);
    const cells = new Map<string, number[]>();
    let outside = 0;
    for (const l of lines) {
      const r = rowOf(l.y, b);
      if (r < 0) { outside++; continue; }
      const k = `${r}:${colOf(l.x)}`;
      cells.set(k, [...(cells.get(k) ?? []), l.y]);
    }
    let c = invalid * 5 + outside * 5;
    for (const [k, ys] of cells) {
      const r = Number(k.split(":")[0]);
      c += Math.abs((Math.max(...ys) + Math.min(...ys)) / 2 - centers[r]);
    }
    return c;
  };
  let bestH = 8;
  let bestCost = Infinity;
  for (let h = 3; h <= 30; h += 0.1) {
    const c = cost(h);
    if (c < bestCost - 1e-9) { bestCost = c; bestH = h; }
  }
  const { b } = boundariesFor(bestH);

  const grid: Item[][][] = centers.map(() => starts.map(() => []));
  anchors.forEach((a, r) => grid[r][0].push(a));
  for (const l of lines) {
    const r = rowOf(l.y, b);
    if (r >= 0) grid[r][colOf(l.x)].push(l);
  }

  const rows = grid.map((row) =>
    row.map((cell) => {
      const byLine = new Map<number, Item[]>();
      for (const it of cell) {
        const k = Math.round(it.y * 2) / 2;
        byLine.set(k, [...(byLine.get(k) ?? []), it]);
      }
      return [...byLine.entries()]
        .sort((p, q) => q[0] - p[0])
        .map(([, its]) => its.sort((p, q) => p.x - q.x).map((i) => i.str).join(" ").replace(/\s+/g, " ").trim())
        .filter(Boolean)
        .join("\n");
    }),
  );
  return { headers, rows };
}

export async function extractPdfTable(bytes: Uint8Array): Promise<{ values: string[][]; warnings: string[] }> {
  const pdf = await getDocumentProxy(bytes);
  const warnings: string[] = [];
  let headers: string[] | null = null;
  const rows: string[][] = [];
  for (let p = 1; p <= pdf.numPages; p++) {
    const page = await pdf.getPage(p);
    const content = await page.getTextContent();
    const items: Item[] = [];
    for (const raw of content.items) {
      if (!("str" in raw) || !raw.str.trim()) continue;
      items.push({ x: raw.transform[4], y: raw.transform[5], w: raw.width, size: Math.abs(raw.transform[0]) || raw.height || 5, str: raw.str });
    }
    const table = tablePage(items);
    if (!table) {
      warnings.push(`Page ${p}: no header row found; skipped.`);
      continue;
    }
    if (!headers) headers = table.headers;
    else if (table.headers.length !== headers.length) warnings.push(`Page ${p}: column layout differs from page 1.`);
    const width = headers.length;
    rows.push(...table.rows.map((r) => Array.from({ length: width }, (_, i) => r[i] ?? "")));
  }
  if (!headers) return { values: [], warnings: [...warnings, "No table found in the PDF."] };
  return { values: [headers, ...rows], warnings };
}
