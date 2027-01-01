/**
 * LabelCanvas: the sticker as it prints (LabelCard), with a frame over each part.
 * Click to select, drag to move (snaps to the middle), drag the corner to resize, arrow keys for small steps.
 */
import { useRef, useState, type KeyboardEvent, type PointerEvent as ReactPointerEvent } from "react";
import { LabelCard } from "@/components/labels/label-card";
import { renderTemplate, type BarcodeBlock, type LabelConfig, type LabelField, type LabelValues, type PrinterProfile } from "@/lib/label-settings";
import { textCut } from "@/lib/label-text";
import { cn } from "@/lib/utils";

const PT_MM = 25.4 / 72;
export type CanvasSelection = { kind: "field"; id: string } | { kind: "barcode" } | null;
type Box = { x: number; y: number; w: number; h: number };

const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));
const r1 = (v: number) => Math.round(v * 10) / 10;

export function LabelCanvas({ config, printer, values, scale, selection, onSelect, onPatchField, onPatchBarcode, onEditText }: {
  config: LabelConfig; printer: PrinterProfile; values: LabelValues; /** px per mm */ scale: number; selection: CanvasSelection;
  onSelect: (s: CanvasSelection) => void; onPatchField: (id: string, patch: Partial<LabelField>) => void; onPatchBarcode: (patch: Partial<BarcodeBlock>) => void; onEditText: () => void;
}) {
  const drag = useRef<{ mode: "move" | "resize"; x: number; y: number; from: Box } | null>(null);
  const [mid, setMid] = useState<{ x: boolean; y: boolean }>({ x: false, y: false });
  const { widthMm: W, heightMm: H } = printer;

  const frame = (key: string, name: string, box: Box, active: boolean, note: string, select: () => void, move: (x: number, y: number) => void, resize: (w: number, h: number) => void, edit?: () => void) => {
    const down = (mode: "move" | "resize") => (e: ReactPointerEvent<HTMLElement>) => {
      if (e.button) return;
      e.stopPropagation();
      select();
      e.currentTarget.setPointerCapture(e.pointerId);
      drag.current = { mode, x: e.clientX, y: e.clientY, from: box };
    };
    const go = (e: ReactPointerEvent<HTMLElement>) => {
      const d = drag.current;
      if (!d) return;
      e.stopPropagation();
      const dx = (e.clientX - d.x) / scale, dy = (e.clientY - d.y) / scale;
      if (Math.abs(e.clientX - d.x) + Math.abs(e.clientY - d.y) < 3) return;
      if (d.mode === "resize") { resize(r1(clamp(d.from.w + dx, 3, W + 10)), r1(clamp(d.from.h + dy, 1, H + 10))); return; }
      let x = clamp(d.from.x + dx, -5, W), y = clamp(d.from.y + dy, -5, H);
      const cx = (W - d.from.w) / 2, cy = (H - d.from.h) / 2;
      const nearX = Math.abs(x - cx) < 0.7, nearY = Math.abs(y - cy) < 0.7;
      if (nearX) x = cx;
      if (nearY) y = cy;
      setMid({ x: nearX, y: nearY });
      move(r1(x), r1(y));
    };
    const end = () => { drag.current = null; setMid({ x: false, y: false }); };
    const keys = (e: KeyboardEvent) => {
      const step = e.shiftKey ? 2 : 0.5;
      const by = ({ ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] } as Record<string, [number, number]>)[e.key];
      if (!by) return;
      e.preventDefault();
      move(r1(box.x + by[0]), r1(box.y + by[1]));
    };
    return (
      <div key={key} role="button" tabIndex={0} aria-pressed={active} aria-label={`${name}${note ? `, ${note}` : ""}. Arrow keys move it.`}
        onPointerDown={down("move")} onPointerMove={go} onPointerUp={end} onPointerCancel={end} onFocus={select} onKeyDown={keys} onDoubleClick={edit}
        className={cn("absolute cursor-move touch-none outline-none", active ? "z-10 ring-2 ring-primary" : "hover:ring-1 hover:ring-primary/70", note && !active && "ring-1 ring-destructive/60")}
        style={{ left: box.x * scale, top: box.y * scale, width: box.w * scale, height: Math.max(box.h * scale, 10) }}>
        {note === "empty" ? <span className="block truncate text-[11px] italic leading-none text-neutral-500">{name} (empty)</span> : null}
        {active ? <span onPointerDown={down("resize")} onPointerMove={go} onPointerUp={end} onPointerCancel={end} className="absolute -bottom-2.5 -right-2.5 grid size-6 cursor-nwse-resize touch-none place-items-center" title="Drag to make it bigger or smaller"><span className="size-3.5 rounded-full border-2 border-white bg-primary shadow" /></span> : null}
      </div>
    );
  };

  const b = config.barcode;
  return (
    <div className="relative shrink-0 select-none" style={{ width: W * scale, height: H * scale }} onPointerDown={() => onSelect(null)}>
      <LabelCard design={config} size={printer} values={values} scale={scale} className="rounded-sm shadow-md ring-1 ring-border" />
      {mid.x ? <span className="pointer-events-none absolute inset-y-0 left-1/2 w-px bg-primary" /> : null}
      {mid.y ? <span className="pointer-events-none absolute inset-x-0 top-1/2 h-px bg-primary" /> : null}
      {config.fields.filter((f) => f.enabled).map((f) => {
        const text = renderTemplate(f.template, values);
        return frame(f.id, f.label, { x: f.xMm, y: f.yMm, w: f.widthMm, h: f.fontPt * PT_MM * 1.1 }, selection?.kind === "field" && selection.id === f.id, !text ? "empty" : textCut(text, f) ? "cut" : "",
          () => onSelect({ kind: "field", id: f.id }), (xMm, yMm) => onPatchField(f.id, { xMm, yMm }),
          (widthMm, h) => onPatchField(f.id, { widthMm, fontPt: clamp(Math.round((h / (PT_MM * 1.1)) * 2) / 2, 3, 72) }), onEditText);
      })}
      {b.enabled ? frame("barcode", "Barcode", { x: b.xMm, y: b.yMm, w: b.widthMm, h: b.heightMm }, selection?.kind === "barcode", "",
        () => onSelect({ kind: "barcode" }), (xMm, yMm) => onPatchBarcode({ xMm, yMm }), (widthMm, heightMm) => onPatchBarcode({ widthMm: Math.max(5, widthMm), heightMm: Math.max(2, heightMm) })) : null}
    </div>
  );
}
