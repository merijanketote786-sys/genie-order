import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { LabelCard, type LabelDesign } from "./label-card";
import { cellAt, pageSize, type JobPage, type LabelRow } from "@/lib/label-job";
import type { LabelValues, PrinterProfile } from "@/lib/label-settings";

export type SheetJob = { pages: JobPage[]; done: (root: HTMLElement) => void; failed: (e: Error) => void };

/** Draws the pages of one print job off-screen, waits for every barcode, then hands them over. Nothing is mounted between jobs. */
export function PrintSheet({ job, design, size, valuesFor }: { job: SheetJob; design: LabelDesign; size: PrinterProfile; valuesFor: (r: LabelRow) => LabelValues }) {
  // The job prints as it was when Print was pressed, whatever changes on the screen meanwhile.
  const [frozen] = useState(() => ({ design, size, valuesFor }));
  const host = useRef<HTMLDivElement>(null);
  const page = useMemo(() => pageSize(frozen.size), [frozen]);
  useEffect(() => {
    let stop = false;
    const started = Date.now();
    const look = () => {
      const root = host.current;
      if (stop || !root) return;
      const waiting = [...root.querySelectorAll<HTMLElement>(".label-code:not([data-bad])")].some((c) => !c.querySelector("svg *"));
      if (!waiting) { job.done(root); return; }
      if (Date.now() - started > 20_000) { job.failed(new Error("The barcodes could not be drawn. Check your internet and try again.")); return; }
      window.setTimeout(look, 60);
    };
    window.setTimeout(look, 60);
    return () => { stop = true; };
  }, [job]);
  return createPortal(
    <div ref={host} aria-hidden="true" style={{ position: "fixed", left: -20000, top: 0 }}>
      {job.pages.map((p, n) => (
        <div key={n} className="label-page" data-copies={p.copies} style={{ position: "relative", overflow: "hidden", background: "#fff", width: `${page.widthMm}mm`, height: `${page.heightMm}mm` }}>
          {p.cells.map((r, i) => {
            if (!r) return null;
            const at = cellAt(frozen.size, i);
            return <div key={i} style={{ position: "absolute", left: `${at.leftMm}mm`, top: `${at.topMm}mm` }}><LabelCard design={frozen.design} size={frozen.size} values={frozen.valuesFor(r)} /></div>;
          })}
        </div>
      ))}
    </div>,
    document.body,
  );
}
