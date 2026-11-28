import {
  BlendMode,
  LineCapStyle,
  LineJoinStyle,
  PDFCheckBox,
  PDFDocument,
  PDFDropdown,
  PDFFont,
  PDFOptionList,
  PDFRadioGroup,
  PDFTextField,
  StandardFonts,
  degrees,
  popGraphicsState,
  pushGraphicsState,
  rgb,
  setLineJoin,
} from "pdf-lib";
import type { PDFPageProxy, Widget } from "./pdf";
import { viewportFor } from "./pdf";
import { embedEditable } from "./editable";
import { dashPattern, hasArrowHead, inkBounds, isLineShape, shapeLineBounds, matrixBaseline, matrixBracketPath, matrixCell, matrixStroke, rotatePoint, shaftPath, shapeHead, smoothPath } from "./geometry";
import {
  FONTS,
  HIGHLIGHT_OPACITY,
  MARK_PATHS,
  TEXT_LINE_HEIGHT,
  type Annotation,
  type DocState,
  type FieldValue,
  type FontFamily,
  type Point,
} from "./types";

function hexToRgb(hex: string) {
  const n = parseInt(hex.replace("#", ""), 16);
  return rgb(((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255);
}

/** Replace characters a standard PDF font cannot encode. */
export function encodable(font: PDFFont, line: string): string {
  let out = "";
  for (const ch of line) {
    try {
      font.encodeText(ch);
      out += ch;
    } catch {
      out += "?";
    }
  }
  return out;
}

const STD: Record<FontFamily, [StandardFonts, StandardFonts]> = {
  helvetica: [StandardFonts.Helvetica, StandardFonts.HelveticaBold],
  times: [StandardFonts.TimesRoman, StandardFonts.TimesRomanBold],
  courier: [StandardFonts.Courier, StandardFonts.CourierBold],
};

function fillFields(doc: PDFDocument, fields: Record<string, FieldValue>, original: Record<string, FieldValue>, helv: () => Promise<PDFFont>) {
  return (async () => {
    let form;
    try {
      form = doc.getForm();
    } catch {
      return;
    }
    for (const [name, value] of Object.entries(fields)) {
      if (JSON.stringify(value) === JSON.stringify(original[name])) continue;
      let f;
      try {
        f = form.getField(name);
      } catch {
        continue;
      }
      try {
        if (f instanceof PDFTextField) {
          const font = await helv();
          f.setText(encodable(font, String(value ?? "")));
        } else if (f instanceof PDFCheckBox) {
          if (value) f.check();
          else f.uncheck();
        } else if (f instanceof PDFRadioGroup) {
          if (typeof value === "string" && value) f.select(value);
          else f.clear();
        } else if (f instanceof PDFDropdown || f instanceof PDFOptionList) {
          if (typeof value === "string" && value) f.select(value);
          else f.clear();
        }
      } catch (e) {
        console.warn("Could not fill field", name, e);
      }
    }
  })();
}

/**
 * Apply the document state (page order/rotation, annotations, form values) to
 * a copy of the original PDF and return the new bytes. Annotations are merged
 * into the page content.
 */

type Bounds = { x0: number; y0: number; x1: number; y1: number };
const fromBox = (b: { x: number; y: number; w: number; h: number }): Bounds => ({ x0: b.x, y0: b.y, x1: b.x + b.w, y1: b.y + b.h });

/** Edges (page view units) of an item, for widening pages to hold side notes. */
async function itemBounds(a: Annotation, font: (name: StandardFonts) => Promise<PDFFont>): Promise<Bounds | null> {
  const span = (pts: Point[]): Bounds => ({
    x0: Math.min(...pts.map((p) => p[0])),
    y0: Math.min(...pts.map((p) => p[1])),
    x1: Math.max(...pts.map((p) => p[0])),
    y1: Math.max(...pts.map((p) => p[1])),
  });
  const turned = (x: number, y: number, w: number, h: number, rot: number) =>
    span([[x, y], [x + w, y], [x, y + h], [x + w, y + h]].map((p) => rotatePoint(p as Point, rot, [x, y])));
  switch (a.kind) {
    case "ink":
      return fromBox(inkBounds(a.points, a.width / 2));
    case "shape": {
      if (isLineShape(a.shape)) return fromBox(shapeLineBounds(a, a.width / 2 + 4));
      const hw = a.width / 2;
      return { x0: Math.min(a.x1, a.x2) - hw, y0: Math.min(a.y1, a.y2) - hw, x1: Math.max(a.x1, a.x2) + hw, y1: Math.max(a.y1, a.y2) + hw };
    }
    case "mark":
      return { x0: a.x, y0: a.y, x1: a.x + a.size, y1: a.y + a.size };
    case "highlight":
    case "whiteout":
    case "matrix":
      return { x0: a.x, y0: a.y, x1: a.x + a.w, y1: a.y + a.h };
    case "image":
      return turned(a.x, a.y, a.w, a.h, a.rot);
    case "text": {
      if (!a.text.trim()) return null;
      const f = await font(STD[a.font][a.bold ? 1 : 0]);
      const lines = a.text.split("\n");
      const w = Math.max(...lines.map((l) => f.widthOfTextAtSize(encodable(f, l), a.size)));
      return turned(a.x, a.y, w, lines.length * a.size * TEXT_LINE_HEIGHT, a.rot);
    }
  }
}

export async function buildEditedPdf(
  original: Uint8Array,
  pdfPages: PDFPageProxy[],
  state: DocState,
  originalFields: Record<string, FieldValue> = {},
  _widgets: Widget[] = [],
  /** Saved pages grow sideways to hold anything placed beside them. */
  { widenForSideNotes = true }: { widenForSideNotes?: boolean } = {},
): Promise<Uint8Array> {
  const doc = await PDFDocument.load(original, { ignoreEncryption: true });
  const libPages = doc.getPages();
  const fontCache = new Map<StandardFonts, PDFFont>();
  const font = async (name: StandardFonts) => {
    let f = fontCache.get(name);
    if (!f) {
      f = await doc.embedFont(name);
      fontCache.set(name, f);
    }
    return f;
  };
  const imageCache = new Map<string, Awaited<ReturnType<PDFDocument["embedPng"]>>>();

  await fillFields(doc, state.fields, originalFields, () => font(StandardFonts.Helvetica));

  // Blank pages added in Quillmark.
  const unchanged =
    state.pages.length === libPages.length && state.pages.every((p, i) => p.src === i && !p.blank);
  for (const ref of state.pages) if (ref.blank) libPages[ref.src] = doc.addPage([ref.blank.w, ref.blank.h]);

  for (const ref of state.pages) {
    const page = libPages[ref.src];
    const vp = viewportFor(pdfPages[ref.src], ref.rot);
    const toPdf = (p: Point): Point => {
      const [px, py] = vp.convertToPdfPoint(p[0], p[1]);
      return [px, py];
    };
    // Angle (degrees, PDF convention) of an on-screen direction at a point.
    const angleOf = (p: Point, screenDeg: number) => {
      const [ax, ay] = toPdf(p);
      const q = rotatePoint([p[0] + 1, p[1]], screenDeg, p);
      const [bx, by] = toPdf(q);
      return (Math.atan2(by - ay, bx - ax) * 180) / Math.PI;
    };

    const anns = state.annotations
      .filter((a) => a.pageId === ref.id)
      .map((a, i) => ({ a, i }))
      // Draw in the order items were added, so a whiteout covers anything
      // placed before it (and text typed afterwards sits on top).
      .map((p) => p.a);

    for (const a of anns) {
      if (a.kind === "highlight" || a.kind === "whiteout") {
        const [x1, y1] = toPdf([a.x, a.y]);
        const [x2, y2] = toPdf([a.x + a.w, a.y + a.h]);
        page.drawRectangle({
          x: Math.min(x1, x2),
          y: Math.min(y1, y2),
          width: Math.abs(x2 - x1),
          height: Math.abs(y2 - y1),
          color: hexToRgb(a.color),
          ...(a.kind === "highlight" ? { opacity: HIGHLIGHT_OPACITY, blendMode: BlendMode.Multiply } : {}),
        });
      } else if (a.kind === "ink" || a.kind === "mark") {
        let pts: Point[][];
        let width: number;
        if (a.kind === "ink") {
          pts = [a.points];
          width = a.width;
        } else {
          // Parse the 0..1 mark path into polylines inside the mark's box.
          pts = [];
          for (const seg of MARK_PATHS[a.mark].split("M").filter((s) => s.trim())) {
            const nums = seg.replace(/L/g, " ").trim().split(/\s+/).map(Number);
            const line: Point[] = [];
            for (let i = 0; i < nums.length; i += 2) line.push([a.x + nums[i] * a.size, a.y + nums[i + 1] * a.size]);
            pts.push(line);
          }
          width = Math.max(1, a.size * 0.13);
        }
        page.pushOperators(pushGraphicsState(), setLineJoin(LineJoinStyle.Round));
        for (const line of pts) {
          const pdfPts = line.map(toPdf);
          // drawSvgPath treats y as pointing down from the origin, so negate y.
          const path =
            a.kind === "ink"
              ? smoothPath(pdfPts.map(([x, y]) => [x, -y] as Point))
              : pdfPts.map(([x, y], i) => `${i ? "L" : "M"} ${x} ${-y}`).join(" ");
          const hl = a.kind === "ink" && a.hl;
          page.drawSvgPath(path, {
            x: 0,
            y: 0,
            borderColor: hexToRgb(a.color),
            borderWidth: width,
            borderLineCap: hl ? LineCapStyle.Butt : LineCapStyle.Round,
            ...(hl ? { borderOpacity: HIGHLIGHT_OPACITY, blendMode: BlendMode.Multiply } : {}),
          });
        }
        page.pushOperators(popGraphicsState());
      } else if (a.kind === "shape") {
        const color = hexToRgb(a.color);
        const dash = dashPattern(a.dash, a.width);
        const border = dash ? { borderDashArray: dash, borderLineCap: LineCapStyle.Round } : {};
        if (isLineShape(a.shape)) {
          // drawSvgPath treats y as pointing down from the origin, so negate y.
          const flip = (p: Point): Point => {
            const [x, y] = toPdf(p);
            return [x, -y];
          };
          page.drawSvgPath(shaftPath(a, flip), { x: 0, y: 0, borderColor: color, borderWidth: a.width, borderLineCap: LineCapStyle.Round, ...(dash ? { borderDashArray: dash } : {}) });
          // Only the shaft takes the line style; the arrowhead stays solid.
          if (hasArrowHead(a.shape)) {
            for (const hp of shapeHead(a, a.width)) {
              const [sx, sy] = toPdf(hp);
              const [ex, ey] = toPdf([a.x2, a.y2]);
              page.drawLine({ start: { x: sx, y: sy }, end: { x: ex, y: ey }, thickness: a.width, color, lineCap: LineCapStyle.Round });
            }
          }
        } else {
          const [px1, py1] = toPdf([a.x1, a.y1]);
          const [px2, py2] = toPdf([a.x2, a.y2]);
          const x = Math.min(px1, px2);
          const y = Math.min(py1, py2);
          const w = Math.abs(px2 - px1);
          const h = Math.abs(py2 - py1);
          if (a.shape === "rect") page.drawRectangle({ x, y, width: w, height: h, borderColor: color, borderWidth: a.width, ...border });
          else page.drawEllipse({ x: x + w / 2, y: y + h / 2, xScale: w / 2, yScale: h / 2, borderColor: color, borderWidth: a.width, ...border });
        }
      } else if (a.kind === "matrix") {
        const color = hexToRgb(a.color);
        // drawSvgPath treats y as pointing down from the origin, so negate y.
        page.drawSvgPath(
          matrixBracketPath(a, (p) => {
            const [x, y] = toPdf(p);
            return [x, -y];
          }),
          { x: 0, y: 0, borderColor: color, borderWidth: matrixStroke(a), borderLineCap: LineCapStyle.Round },
        );
        const f = await font(STD[a.font][a.bold ? 1 : 0]);
        for (let r = 0; r < a.rows; r++)
          for (let c = 0; c < a.cols; c++) {
            const txt = encodable(f, (a.cells[r * a.cols + c] ?? "").trim());
            if (!txt) continue;
            const cell = matrixCell(a, r, c);
            const tw = f.widthOfTextAtSize(txt, a.size);
            const start: Point = [cell.x + (cell.w - tw) / 2, matrixBaseline(cell, a.size)];
            const [px, py] = toPdf(start);
            page.drawText(txt, { x: px, y: py, size: a.size, font: f, color, rotate: degrees(angleOf(start, 0)) });
          }
      } else if (a.kind === "text") {
        if (!a.text.trim()) continue;
        const f = await font(STD[a.font][a.bold ? 1 : 0]);
        const lh = a.size * TEXT_LINE_HEIGHT;
        const base = FONTS[a.font].baseline;
        a.text.split("\n").forEach((line, i) => {
          const start = rotatePoint([a.x, a.y + i * lh + a.size * base], a.rot, [a.x, a.y]);
          const [px, py] = toPdf(start);
          page.drawText(encodable(f, line), {
            x: px,
            y: py,
            size: a.size,
            font: f,
            color: hexToRgb(a.color),
            rotate: degrees(angleOf(start, a.rot)),
          });
        });
      } else if (a.kind === "image") {
        let img = imageCache.get(a.src);
        if (!img) {
          img = a.src.startsWith("data:image/png") ? await doc.embedPng(a.src) : await doc.embedJpg(a.src);
          imageCache.set(a.src, img);
        }
        // drawImage anchors at the image's bottom-left corner.
        const corner = rotatePoint([a.x, a.y + a.h], a.rot, [a.x, a.y]);
        const [px, py] = toPdf(corner);
        page.drawImage(img, {
          x: px,
          y: py,
          width: a.w,
          height: a.h,
          rotate: degrees(angleOf(corner, a.rot)),
          ...(a.blend === "multiply" ? { blendMode: BlendMode.Multiply } : {}),
        });
      }
    }
    // Side notes: widen the page so things written beside it are kept.
    // (After the page is turned, notes beside it can end up above or below.)
    if (widenForSideNotes) {
      let [lx, ly, hx, hy] = [0, 0, vp.width, vp.height];
      for (const a of anns) {
        const b = await itemBounds(a, font);
        if (!b) continue;
        lx = Math.min(lx, b.x0);
        ly = Math.min(ly, b.y0);
        hx = Math.max(hx, b.x1);
        hy = Math.max(hy, b.y1);
      }
      const pad = 12;
      const out = (v: number, edge: number, dir: 1 | -1) => (dir * (v - edge) > 0.5 ? v + dir * pad : edge);
      const l = out(lx, 0, -1);
      const t = out(ly, 0, -1);
      const r = out(hx, vp.width, 1);
      const btm = out(hy, vp.height, 1);
      if (l !== 0 || t !== 0 || r !== vp.width || btm !== vp.height) {
        const pts = [toPdf([l, t]), toPdf([r, t]), toPdf([l, btm]), toPdf([r, btm])];
        const box = page.getMediaBox();
        const x0 = Math.min(box.x, ...pts.map((p) => p[0]));
        const y0 = Math.min(box.y, ...pts.map((p) => p[1]));
        const x1 = Math.max(box.x + box.width, ...pts.map((p) => p[0]));
        const y1 = Math.max(box.y + box.height, ...pts.map((p) => p[1]));
        page.setMediaBox(x0, y0, x1 - x0, y1 - y0);
        page.setCropBox(x0, y0, x1 - x0, y1 - y0);
      }
    }
    if (ref.rot) page.setRotation(degrees((page.getRotation().angle + ref.rot) % 360));
  }

  // Page order and deletions.
  if (!unchanged) {
    for (let i = doc.getPageCount() - 1; i >= 0; i--) doc.removePage(i);
    state.pages.forEach((ref, i) => doc.insertPage(i, libPages[ref.src]));
  }
  // Keep the changes editable when Quillmark opens this file again.
  if (state.annotations.length || !unchanged || state.pages.some((p) => p.rot)) embedEditable(doc, original, state);
  return doc.save({ useObjectStreams: false });
}
