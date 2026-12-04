import { useState } from "react";
import {
  MAX_NEW_PAGES,
  PAPER,
  clampPages,
  createBlankPdf,
  loadNewDocOptions,
  storeNewDocOptions,
  type NewDocOptions,
  type Orientation,
  type PaperSize,
} from "./newdoc";

/** A small page outline, drawn to scale, for the size and orientation choices. */
function PageShape({ w, h, max = 34 }: { w: number; h: number; max?: number }) {
  const s = max / Math.max(w, h);
  return <span className="page-shape" style={{ width: Math.round(w * s), height: Math.round(h * s) }} aria-hidden="true" />;
}

/** Asks for page size, orientation and page count, then makes the blank PDF. */
export function NewDocDialog({ onCreate, onCancel }: { onCreate: (f: File) => void; onCancel: () => void }) {
  const [o, setO] = useState<NewDocOptions>(loadNewDocOptions);
  const [pagesText, setPagesText] = useState(String(o.pages));
  const [busy, setBusy] = useState(false);
  const set = (patch: Partial<NewDocOptions>) => setO((cur) => ({ ...cur, ...patch }));
  const setPages = (n: number) => {
    const v = clampPages(n);
    set({ pages: v });
    setPagesText(String(v));
  };

  const create = async () => {
    if (busy) return;
    setBusy(true);
    const final = { ...o, pages: clampPages(Number(pagesText) || o.pages) };
    storeNewDocOptions(final);
    try {
      onCreate(await createBlankPdf(final));
    } finally {
      setBusy(false);
    }
  };

  const paper = PAPER[o.size];
  return (
    <div className="modal-backdrop" onPointerDown={onCancel}>
      <div
        className="modal new-doc"
        role="dialog"
        aria-label="New blank PDF"
        onPointerDown={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          if (e.key === "Escape") onCancel();
          if (e.key === "Enter" && !(e.target instanceof HTMLButtonElement)) create();
        }}
      >
        <div className="modal-head">
          <h2>New blank PDF</h2>
        </div>

        <div className="nd-section">
          <span className="nd-label">Page size</span>
          <div className="nd-options">
            {(Object.keys(PAPER) as PaperSize[]).map((k) => {
              const p = PAPER[k];
              return (
                <button key={k} className={`nd-option ${o.size === k ? "on" : ""}`} onClick={() => set({ size: k })} aria-pressed={o.size === k}>
                  <PageShape w={p.w} h={p.h} />
                  <span className="nd-name">{p.label}</span>
                  <span className="nd-detail">{p.detail}</span>
                </button>
              );
            })}
          </div>
        </div>

        <div className="nd-section">
          <span className="nd-label">Orientation</span>
          <div className="nd-options">
            {(["portrait", "landscape"] as Orientation[]).map((k) => (
              <button key={k} className={`nd-option ${o.orientation === k ? "on" : ""}`} onClick={() => set({ orientation: k })} aria-pressed={o.orientation === k}>
                <PageShape w={k === "portrait" ? paper.w : paper.h} h={k === "portrait" ? paper.h : paper.w} />
                <span className="nd-name">{k === "portrait" ? "Portrait" : "Landscape"}</span>
              </button>
            ))}
          </div>
        </div>

        <div className="nd-section">
          <span className="nd-label">Number of pages</span>
          <div className="nd-pages">
            <button className="chip" onClick={() => setPages(o.pages - 1)} disabled={o.pages <= 1} aria-label="Fewer pages">
              −
            </button>
            <input
              className="text-input nd-count"
              inputMode="numeric"
              aria-label="Number of pages"
              value={pagesText}
              onChange={(e) => {
                const t = e.target.value.replace(/\D/g, "").slice(0, 3);
                setPagesText(t);
                if (t) set({ pages: clampPages(Number(t)) });
              }}
              onBlur={() => setPages(Number(pagesText) || 1)}
            />
            <button className="chip" onClick={() => setPages(o.pages + 1)} disabled={o.pages >= MAX_NEW_PAGES} aria-label="More pages">
              +
            </button>
            <span className="nd-hint">You can add or remove pages later from the page thumbnails.</span>
          </div>
        </div>

        <div className="modal-foot">
          <div className="actions">
            <button className="ghost" onClick={onCancel}>
              Cancel
            </button>
            <button className="primary" onClick={create} disabled={busy} autoFocus>
              Create PDF
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
