// Turn an uploaded recruiting-form export (CSV preferred, PDF best-effort) into a RecruitingImport.
import { parseCsv } from "@/lib/csv";
import type { RecruitingImport } from "@/lib/directory/types";
import { normalizeRecruitingRows } from "./parse";
import { extractPdfTable } from "./pdf";

export const MAX_IMPORT_BYTES = 4 * 1024 * 1024;

export async function parseRecruitingFile(fileName: string, bytes: Uint8Array): Promise<RecruitingImport> {
  if (bytes.byteLength > MAX_IMPORT_BYTES) throw new Error("File is larger than 4 MB.");
  const lower = fileName.toLowerCase();
  if (lower.endsWith(".pdf")) {
    const { values, warnings } = await extractPdfTable(bytes);
    const imp = normalizeRecruitingRows(values, { sourceFormat: "pdf", sourceRef: fileName });
    imp.warnings.unshift("PDF printouts cut off long answers. For complete data, import the CSV export instead.", ...warnings);
    return imp;
  }
  if (lower.endsWith(".csv")) {
    const text = new TextDecoder("utf-8").decode(bytes);
    return normalizeRecruitingRows(parseCsv(text), { sourceFormat: "csv", sourceRef: fileName });
  }
  throw new Error("Please upload a .csv (preferred) or .pdf file.");
}
