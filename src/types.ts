// All annotation coordinates are in page "view space" at zoom 1:
// PDF points, origin at the top-left of the page as it is displayed
// (after the page's rotation is applied), y pointing down.

export type Point = [number, number];

interface Base {
  id: string;
  pageId: string;
}

export type FontFamily = "helvetica" | "times" | "courier";

export interface TextAnnotation extends Base {
  kind: "text";
  x: number;
  y: number; // top of the first line
  text: string;
  size: number;
  color: string;
  font: FontFamily;
  bold: boolean;
  rot: number; // degrees clockwise on screen: 0, 90, 180, 270
}

export interface InkAnnotation extends Base {
  kind: "ink";
  points: Point[];
  color: string;
  width: number;
  hl?: boolean; // highlighter stroke: translucent, flat (square) ends
}

export interface RectAnnotation extends Base {
  kind: "highlight" | "whiteout";
  x: number;
  y: number;
  w: number;
  h: number;
  color: string;
}

export interface ImageAnnotation extends Base {
  kind: "image";
  x: number;
  y: number;
  w: number;
  h: number;
  src: string; // data: URL (PNG or JPEG)
  rot: number;
  role?: "signature" | "initials";
  /** A block lifted from the page: its white background lets what's underneath show through. */
  blend?: "multiply";
}

export interface MarkAnnotation extends Base {
  kind: "mark";
  mark: "check" | "cross";
  x: number;
  y: number;
  size: number;
  color: string;
}

export type ShapeKind = "line" | "arrow" | "curve" | "curvearrow" | "rect" | "ellipse";

/** How a shape's outline is drawn. Missing means solid (older files). */
export type LineDash = "solid" | "dots" | "short" | "long";

export interface ShapeAnnotation extends Base {
  kind: "shape";
  shape: ShapeKind;
  /** Line/arrow: start and end (the arrowhead is at x2, y2). Rect/ellipse: opposite corners. */
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  color: string;
  width: number;
  dash?: LineDash;
  /** Curves: the bend's control point (a quadratic curve from 1 to 2). */
  cx?: number;
  cy?: number;
}

export type MatrixBracket = "square" | "round";

/** A maths matrix: brackets around a grid of typed cells. */
export interface MatrixAnnotation extends Base {
  kind: "matrix";
  x: number;
  y: number;
  w: number;
  h: number;
  rows: number;
  cols: number;
  /** Row by row, rows * cols entries. */
  cells: string[];
  bracket: MatrixBracket;
  color: string;
  size: number;
  font: FontFamily;
  bold?: boolean;
}

export type Annotation =
  | MatrixAnnotation
  | ShapeAnnotation
  | TextAnnotation
  | InkAnnotation
  | RectAnnotation
  | ImageAnnotation
  | MarkAnnotation;

export type Tool =
  | "select"
  | "text"
  | "marker"
  | "highlight"
  | "whiteout"
  | "edittext" // retype a line of the PDF's own text
  | "area" // select a block of the page to move, cut or copy
  | ShapeKind
  | "matrix"
  | "check"
  | "cross"
  | "place"; // placing a signature / initials / date stamp

export interface PageRef {
  id: string;
  src: number; // 0-based page index in the original file
  rot: number; // extra clockwise rotation added in this app: 0, 90, 180, 270
  /** A blank page added in Quillmark (size in points); `src` then points past the original pages. */
  blank?: { w: number; h: number };
}

export type FieldValue = string | boolean | string[];

export interface DocState {
  pages: PageRef[];
  annotations: Annotation[];
  fields: Record<string, FieldValue>;
}

export const TEXT_LINE_HEIGHT = 1.2;
export const HIGHLIGHT_OPACITY = 0.4;

export const FONTS: Record<FontFamily, { label: string; css: string; baseline: number }> = {
  // `baseline` is the distance from the top of a line box to the baseline, as a
  // fraction of the font size, for the CSS font on screen. The saved PDF uses
  // the same number so text lands where it was shown.
  helvetica: { label: "Sans (Helvetica)", css: "Helvetica, Arial, sans-serif", baseline: 0.94 },
  times: { label: "Serif (Times)", css: '"Times New Roman", Times, serif', baseline: 0.935 },
  courier: { label: "Mono (Courier)", css: '"Courier New", Courier, monospace', baseline: 0.865 },
};

export function newId(): string {
  return Math.random().toString(36).slice(2, 10);
}

/** Paths for check and cross marks in a 0..1 box. */
export const MARK_PATHS: Record<MarkAnnotation["mark"], string> = {
  check: "M 0.12 0.55 L 0.4 0.82 L 0.9 0.18",
  cross: "M 0.18 0.18 L 0.82 0.82 M 0.82 0.18 L 0.18 0.82",
};
