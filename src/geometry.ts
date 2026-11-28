import type { Annotation, MatrixAnnotation, Point, ShapeAnnotation } from "./types";

export function rotatePoint([x, y]: Point, deg: number, [ox, oy]: Point = [0, 0]): Point {
  const r = (deg * Math.PI) / 180;
  const c = Math.cos(r);
  const s = Math.sin(r);
  const dx = x - ox;
  const dy = y - oy;
  // Screen coordinates (y down): positive degrees turn clockwise.
  return [ox + dx * c - dy * s, oy + dx * s + dy * c];
}

export function normRot(deg: number) {
  return ((Math.round(deg / 90) * 90) % 360 + 360) % 360;
}

/**
 * Move an annotation along with its page when the page turns 90 degrees.
 * `w`/`h` are the page's view size before turning; dir 1 = clockwise.
 */
export function rotateAnnotation(a: Annotation, w: number, h: number, dir: 1 | -1): Annotation {
  const map = ([x, y]: Point): Point => (dir === 1 ? [h - y, x] : [y, w - x]);
  switch (a.kind) {
    case "ink":
      return { ...a, points: a.points.map(map) };
    case "highlight":
    case "whiteout": {
      const [x1, y1] = map([a.x, a.y]);
      const [x2, y2] = map([a.x + a.w, a.y + a.h]);
      return { ...a, x: Math.min(x1, x2), y: Math.min(y1, y2), w: Math.abs(x2 - x1), h: Math.abs(y2 - y1) };
    }
    case "mark": {
      const [cx, cy] = map([a.x + a.size / 2, a.y + a.size / 2]);
      return { ...a, x: cx - a.size / 2, y: cy - a.size / 2 };
    }
    case "shape": {
      const [x1, y1] = map([a.x1, a.y1]);
      const [x2, y2] = map([a.x2, a.y2]);
      if (a.cx === undefined || a.cy === undefined) return { ...a, x1, y1, x2, y2 };
      const [cx, cy] = map([a.cx, a.cy]);
      return { ...a, x1, y1, x2, y2, cx, cy };
    }
    case "matrix": {
      const [x1, y1] = map([a.x, a.y]);
      const [x2, y2] = map([a.x + a.w, a.y + a.h]);
      return { ...a, x: Math.min(x1, x2), y: Math.min(y1, y2) };
    }
    case "text":
    case "image": {
      const [x, y] = map([a.x, a.y]);
      return { ...a, x, y, rot: normRot(a.rot + dir * 90) };
    }
  }
}

export function inkBounds(points: Point[], pad: number) {
  let minX = Infinity,
    minY = Infinity,
    maxX = -Infinity,
    maxY = -Infinity;
  for (const [x, y] of points) {
    minX = Math.min(minX, x);
    minY = Math.min(minY, y);
    maxX = Math.max(maxX, x);
    maxY = Math.max(maxY, y);
  }
  return { x: minX - pad, y: minY - pad, w: maxX - minX + pad * 2, h: maxY - minY + pad * 2 };
}

export function smoothPath(pts: Point[]): string {
  if (pts.length === 0) return "";
  if (pts.length === 1) {
    const [x, y] = pts[0];
    return `M ${x} ${y} L ${x + 0.01} ${y}`;
  }
  let d = `M ${pts[0][0]} ${pts[0][1]}`;
  for (let i = 1; i < pts.length - 1; i++) {
    const [x, y] = pts[i];
    const [nx, ny] = pts[i + 1];
    d += ` Q ${x} ${y} ${(x + nx) / 2} ${(y + ny) / 2}`;
  }
  const last = pts[pts.length - 1];
  d += ` L ${last[0]} ${last[1]}`;
  return d;
}

/** The two short strokes of an arrowhead at (x2, y2), for a line of the given width. */
export function arrowHead(x1: number, y1: number, x2: number, y2: number, width: number): [Point, Point] {
  const len = Math.max(8, width * 4);
  const ang = Math.atan2(y2 - y1, x2 - x1);
  const spread = (28 * Math.PI) / 180;
  return [
    [x2 - len * Math.cos(ang - spread), y2 - len * Math.sin(ang - spread)],
    [x2 - len * Math.cos(ang + spread), y2 - len * Math.sin(ang + spread)],
  ];
}

/**
 * Dash pattern (on, off) for a line style, scaled to the line width. Lines
 * use round caps, which add half the width to each end of every dash, so
 * "dots" are zero-length dashes and the gaps leave room for the caps.
 */
export function dashPattern(dash: string | undefined, width: number): number[] | undefined {
  const u = Math.max(width, 1.5);
  if (dash === "dots") return [0.01, u * 2];
  if (dash === "short") return [u * 2, u * 3];
  if (dash === "long") return [u * 6, u * 5];
  return undefined;
}

/** Snap a drag for Shift: lines to 45° steps, boxes to squares/circles. */
export function snapShape(shape: string, x0: number, y0: number, x1: number, y1: number): [number, number] {
  const dx = x1 - x0;
  const dy = y1 - y0;
  if (isLineShape(shape)) {
    const len = Math.hypot(dx, dy);
    const step = Math.PI / 4;
    const ang = Math.round(Math.atan2(dy, dx) / step) * step;
    return [x0 + len * Math.cos(ang), y0 + len * Math.sin(ang)];
  }
  const side = Math.max(Math.abs(dx), Math.abs(dy));
  return [x0 + side * Math.sign(dx || 1), y0 + side * Math.sign(dy || 1)];
}

// ---- Matrix layout, shared by the screen and the saved PDF ----

type MatrixBox = Pick<MatrixAnnotation, "x" | "y" | "w" | "h" | "rows" | "cols" | "size">;

/** Width of the space each bracket takes at the sides. */
export function matrixBracketWidth(a: MatrixBox) {
  return Math.min(a.w * 0.2, Math.max(4, a.size * 0.6));
}

export function matrixStroke(a: Pick<MatrixAnnotation, "size">) {
  return Math.max(0.8, a.size * 0.07);
}

/** The box of cell (r, c). */
export function matrixCell(a: MatrixBox, r: number, c: number) {
  const bw = matrixBracketWidth(a);
  const cw = (a.w - bw * 2) / a.cols;
  const ch = a.h / a.rows;
  return { x: a.x + bw + c * cw, y: a.y + r * ch, w: cw, h: ch };
}

/** Baseline that centres one line of text of the given size in a cell. */
export function matrixBaseline(cell: { y: number; h: number }, size: number) {
  return cell.y + cell.h / 2 + size * 0.35;
}

/**
 * SVG path for both brackets. `map` turns page points into the path's
 * coordinates (identity on screen; PDF space when saving).
 */
export function matrixBracketPath(a: MatrixAnnotation, map: (p: Point) => Point = (p) => p): string {
  const bw = matrixBracketWidth(a);
  const P = (x: number, y: number) => map([x, y]).join(" ");
  const side = (x0: number, dir: 1 | -1) => {
    // x0 is the bracket's outer edge; dir points into the matrix.
    const out = x0 + dir * bw * 0.2;
    const inn = x0 + dir * bw * 0.85;
    const t = a.y + 1;
    const b = a.y + a.h - 1;
    if (a.bracket === "round") {
      const bulge = x0 + dir * bw * 0.1;
      return `M ${P(inn, t)} C ${P(bulge, a.y + a.h * 0.18)} ${P(bulge, a.y + a.h * 0.82)} ${P(inn, b)}`;
    }
    return `M ${P(inn, t)} L ${P(out, t)} L ${P(out, b)} L ${P(inn, b)}`;
  };
  return `${side(a.x, 1)} ${side(a.x + a.w, -1)}`;
}

/** Default size of a new matrix with this text size. */
export function matrixSize(rows: number, cols: number, size: number) {
  return { w: cols * size * 2.8 + Math.max(4, size * 0.6) * 2, h: rows * size * 1.8 };
}

/** The same matrix with a different number of rows or columns (cells keep their place). */
export function reshapeMatrix(a: MatrixAnnotation, rows: number, cols: number): MatrixAnnotation {
  const bw = matrixBracketWidth(a);
  const cw = (a.w - bw * 2) / a.cols;
  const ch = a.h / a.rows;
  const cells: string[] = [];
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) cells.push(r < a.rows && c < a.cols ? a.cells[r * a.cols + c] ?? "" : "");
  return { ...a, rows, cols, cells, w: bw * 2 + cw * cols, h: ch * rows };
}

// ---- Lines, arrows and curves ----

/** Shapes drawn from one end to the other (rather than in a box). */
export const isLineShape = (s: string) => s === "line" || s === "arrow" || s === "curve" || s === "curvearrow";
export const isCurve = (s: string) => s === "curve" || s === "curvearrow";
export const hasArrowHead = (s: string) => s === "arrow" || s === "curvearrow";

type Ends = Pick<ShapeAnnotation, "shape" | "x1" | "y1" | "x2" | "y2" | "cx" | "cy">;

/** A gentle arch for a new curve, bulging up (or left) from start to end. */
export function defaultBend(x1: number, y1: number, x2: number, y2: number): Point {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const k = 0.4;
  // Perpendicular that points up on screen for a left-to-right drag.
  let nx = dy;
  let ny = -dx;
  if (ny > 0 || (ny === 0 && nx > 0)) {
    nx = -nx;
    ny = -ny;
  }
  return [(x1 + x2) / 2 + nx * k, (y1 + y2) / 2 + ny * k];
}

export function curveControl(a: Ends): Point {
  return a.cx !== undefined && a.cy !== undefined ? [a.cx, a.cy] : defaultBend(a.x1, a.y1, a.x2, a.y2);
}

/** The point halfway along a curve (where its bend handle sits). */
export function curveMid(a: Ends): Point {
  const [cx, cy] = curveControl(a);
  return [(a.x1 + 2 * cx + a.x2) / 4, (a.y1 + 2 * cy + a.y2) / 4];
}

/** Control point that puts the curve's halfway point at m. */
export function controlFromMid(a: Ends, [mx, my]: Point): Point {
  return [2 * mx - (a.x1 + a.x2) / 2, 2 * my - (a.y1 + a.y2) / 2];
}

/** SVG path of a line or curve (no arrowhead). */
export function shaftPath(a: Ends, map: (p: Point) => Point = (p) => p): string {
  const P = (x: number, y: number) => map([x, y]).join(" ");
  if (!isCurve(a.shape)) return `M ${P(a.x1, a.y1)} L ${P(a.x2, a.y2)}`;
  const [cx, cy] = curveControl(a);
  return `M ${P(a.x1, a.y1)} Q ${P(cx, cy)} ${P(a.x2, a.y2)}`;
}

/** The arrowhead strokes at (x2, y2), following the line or curve's direction there. */
export function shapeHead(a: Ends, width: number): [Point, Point] {
  const [fx, fy] = isCurve(a.shape) ? curveControl(a) : [a.x1, a.y1];
  // A control point on top of the end has no direction; fall back to the chord.
  const same = Math.hypot(a.x2 - fx, a.y2 - fy) < 0.01;
  return arrowHead(same ? a.x1 : fx, same ? a.y1 : fy, a.x2, a.y2, width);
}

/** Bounds of a line or curve. */
export function shapeLineBounds(a: Ends, pad: number) {
  if (!isCurve(a.shape)) return inkBounds([[a.x1, a.y1], [a.x2, a.y2]], pad);
  const [cx, cy] = curveControl(a);
  const pts: Point[] = [];
  for (let i = 0; i <= 24; i++) {
    const t = i / 24;
    const u = 1 - t;
    pts.push([u * u * a.x1 + 2 * u * t * cx + t * t * a.x2, u * u * a.y1 + 2 * u * t * cy + t * t * a.y2]);
  }
  return inkBounds(pts, pad);
}
