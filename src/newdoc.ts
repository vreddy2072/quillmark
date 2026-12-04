// Making a new, empty PDF: plain white pages of a chosen size.

import { PDFDocument } from "pdf-lib";

export type PaperSize = "letter" | "a4" | "legal";
export type Orientation = "portrait" | "landscape";

export interface NewDocOptions {
  size: PaperSize;
  orientation: Orientation;
  pages: number;
}

/** Page sizes in PDF points (1/72 inch), portrait. */
export const PAPER: Record<PaperSize, { label: string; detail: string; w: number; h: number }> = {
  letter: { label: "Letter", detail: "8.5 × 11 in", w: 612, h: 792 },
  a4: { label: "A4", detail: "210 × 297 mm", w: 595.28, h: 841.89 },
  legal: { label: "Legal", detail: "8.5 × 14 in", w: 612, h: 1008 },
};

export const MAX_NEW_PAGES = 200;
const KEY = "quillmark.newDoc";
const DEFAULTS: NewDocOptions = { size: "letter", orientation: "portrait", pages: 1 };

/** The choices made last time, so the dialog starts with them. */
export function loadNewDocOptions(): NewDocOptions {
  try {
    const o = JSON.parse(localStorage.getItem(KEY) ?? "null") as Partial<NewDocOptions> | null;
    if (!o) return DEFAULTS;
    return {
      size: o.size && o.size in PAPER ? o.size : DEFAULTS.size,
      orientation: o.orientation === "landscape" ? "landscape" : "portrait",
      pages: clampPages(Number(o.pages) || 1),
    };
  } catch {
    return DEFAULTS;
  }
}

export function storeNewDocOptions(o: NewDocOptions) {
  try {
    localStorage.setItem(KEY, JSON.stringify(o));
  } catch {
    /* ignore */
  }
}

export const clampPages = (n: number) => Math.min(MAX_NEW_PAGES, Math.max(1, Math.round(n)));

let untitledCount = 0;

/** A new PDF with blank white pages, as a file named Untitled.pdf (Untitled 2.pdf, …). */
export async function createBlankPdf(o: NewDocOptions): Promise<File> {
  const p = PAPER[o.size];
  const [w, h] = o.orientation === "landscape" ? [p.h, p.w] : [p.w, p.h];
  const doc = await PDFDocument.create();
  doc.setTitle("Untitled");
  doc.setCreator("Quillmark");
  doc.setProducer("Quillmark");
  for (let i = 0; i < clampPages(o.pages); i++) doc.addPage([w, h]);
  const bytes = await doc.save();
  untitledCount++;
  const name = untitledCount === 1 ? "Untitled.pdf" : `Untitled ${untitledCount}.pdf`;
  return new File([bytes as BlobPart], name, { type: "application/pdf" });
}
