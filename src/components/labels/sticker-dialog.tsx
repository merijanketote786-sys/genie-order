import { useEffect, useState, type ReactNode } from "react";
import { CheckCircle2, Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Fold } from "@/components/settings/sections";
import { NumberBox, Segment, inp } from "@/components/settings/ui";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { PRINTER_PRESETS, chooseSticker, sizeText, type LabelConfig, type PrinterProfile } from "@/lib/label-settings";
import { cellAt, pageSize, perPage } from "@/lib/label-job";
import { cn } from "@/lib/utils";

/** Small drawing of the stickers on their paper. */
export function StickerPicture({ p, box = 44 }: { p: Omit<PrinterProfile, "id">; box?: number }) {
  const full = { id: "", ...p };
  const page = pageSize(full);
  const k = box / Math.max(page.widthMm, page.heightMm);
  return (
    <span className="grid shrink-0 place-items-center" style={{ width: box, height: box }} aria-hidden="true">
      <span className="relative block rounded-[2px] bg-foreground/15" style={{ width: page.widthMm * k, height: page.heightMm * k }}>
        {Array.from({ length: perPage(full) }, (_, i) => { const at = cellAt({ ...full, shiftXMm: 0, shiftYMm: 0 }, i); return <span key={i} className="absolute rounded-[1px] border border-foreground/50 bg-white" style={{ left: at.leftMm * k, top: at.topMm * k, width: p.widthMm * k, height: p.heightMm * k }} />; })}
      </span>
    </span>
  );
}
const Box = ({ label, children }: { label: string; children: ReactNode }) => <label className="block text-xs font-semibold text-muted-foreground">{label}<span className="mt-1 block">{children}</span></label>;

export function StickerDialog({ open, onOpenChange, config, change }: { open: boolean; onOpenChange: (v: boolean) => void; config: LabelConfig; change: (fn: (c: LabelConfig) => LabelConfig) => void }) {
  const [adding, setAdding] = useState(false);
  useEffect(() => { if (open) setAdding(false); }, [open]);
  const now = config.printers.find((p) => p.id === config.activePrinterId) ?? config.printers[0]!;
  const patch = (d: Partial<PrinterProfile>) => change((c) => ({ ...c, printers: c.printers.map((p) => (p.id === now.id ? { ...p, ...d } : p)) }));
  const num = (key: keyof PrinterProfile, label: string, min: number, max: number, whole = false) => (
    <Box label={label}><NumberBox label={label} value={now[key] as number} min={min} max={max} whole={whole} onChange={(v) => { if (v != null) patch({ [key]: v }); }} /></Box>
  );
  const add = (preset: Omit<PrinterProfile, "id">) => {
    if (config.printers.length >= 30) { toast.error("You can keep up to 30 sticker sizes"); return; }
    const id = crypto.randomUUID();
    change((c) => chooseSticker({ ...c, printers: [...c.printers, { id, ...preset }] }, id));
    setAdding(false);
  };
  const remove = () => change((c) => {
    const left = c.printers.filter((p) => p.id !== now.id);
    return left.length ? { ...chooseSticker(c, left[0]!.id), printers: left } : c;
  });
  const a4 = now.media === "a4";
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="w-[min(42rem,calc(100%-2rem))] max-w-none p-4 sm:p-6" onEscapeKeyDown={(e) => e.stopPropagation()}>
        <DialogHeader><DialogTitle>Sticker size</DialogTitle><DialogDescription>{adding ? "Choose the stickers you have. You can change the numbers after." : "Measure one sticker with a ruler: width first, then height. The design changes to fill it."}</DialogDescription></DialogHeader>
        {adding ? (
          <>
            <div className="grid gap-2 sm:grid-cols-2">
              {PRINTER_PRESETS.map((p) => <button key={p.name} type="button" onClick={() => add(p)} className="flex min-h-16 items-center gap-3 rounded-xl border border-border px-3 py-2 text-left text-sm font-semibold text-foreground outline-none hover:border-primary focus-visible:ring-3 focus-visible:ring-ring/30"><StickerPicture p={p} />{p.name}</button>)}
            </div>
            <div><Button variant="ghost" onClick={() => setAdding(false)}>Back</Button></div>
          </>
        ) : (
          <>
            <div role="radiogroup" aria-label="Your sticker sizes" className="grid gap-2 sm:grid-cols-2">
              {config.printers.map((p) => { const on = p.id === now.id; return (
                <button key={p.id} type="button" role="radio" aria-checked={on} onClick={() => change((c) => chooseSticker(c, p.id))} className={cn("flex min-h-16 items-center gap-3 rounded-xl border px-3 py-2 text-left outline-none focus-visible:ring-3 focus-visible:ring-ring/30", on ? "border-primary bg-primary/10" : "border-border hover:bg-muted")}>
                  <StickerPicture p={p} /><span className="min-w-0 flex-1"><span className="block break-words text-sm font-semibold text-foreground">{p.name}</span><span className="block text-xs text-muted-foreground">{sizeText(p)}</span></span>{on ? <CheckCircle2 className="size-5 shrink-0" aria-hidden="true" /> : null}
                </button>); })}
              <button type="button" onClick={() => setAdding(true)} className="flex min-h-16 items-center justify-center gap-2 rounded-xl border border-dashed border-border text-sm font-semibold text-foreground hover:bg-muted"><Plus className="size-4" /> Add another size</button>
            </div>
            <section className="space-y-3 rounded-xl border border-border p-3" aria-label="Chosen sticker">
              <Box label="Name"><input className={inp} maxLength={80} value={now.name} onChange={(e) => patch({ name: e.target.value })} /></Box>
              <Segment label="Where the stickers are" value={now.media} options={[{ v: "roll", l: "Roll (label printer)" }, { v: "a4", l: "A4 page (ordinary printer)" }]} onChange={(v) => patch(v === "a4" ? { media: "a4", rows: Math.max(1, now.rows) } : { media: "roll", columns: Math.min(4, now.columns), leftMm: 0, topMm: 0 })} />
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                {num("widthMm", "Width (mm)", 5, 300)}{num("heightMm", "Height (mm)", 5, 300)}
                {num("columns", "Side by side", 1, a4 ? 10 : 4, true)}
                {a4 ? num("rows", "Rows", 1, 30, true) : null}
                {now.columns > 1 ? num("colGapMm", "Space between (mm)", 0, 50) : null}
                {a4 ? <>{num("leftMm", "Left edge (mm)", 0, 100)}{num("topMm", "Top edge (mm)", 0, 100)}{num("rowGapMm", "Space between rows (mm)", 0, 50)}</> : null}
              </div>
              <Fold label="Print comes out a little off?">
                <div className="grid grid-cols-2 gap-3 pb-1 sm:grid-cols-4">
                  {num("shiftXMm", "Move right (mm)", -20, 20)}{num("shiftYMm", "Move down (mm)", -20, 20)}
                  {!a4 ? <>{num("gapMm", "Gap on the roll (mm)", 0, 20)}<Box label="Printer dots (dpi)"><select className={inp} value={now.dpi} onChange={(e) => patch({ dpi: Number(e.target.value) as 203 })}><option value={203}>203 (most)</option><option value={300}>300</option><option value={600}>600</option></select></Box></> : null}
                </div>
                <p className="text-xs text-muted-foreground">Use a minus number to move left or up.{a4 ? "" : " Gap and dots are used for USB printing only."}</p>
              </Fold>
            </section>
            <div className="flex justify-between gap-2"><Button variant="ghost" className="text-destructive hover:text-destructive" disabled={config.printers.length <= 1} onClick={remove}><Trash2 /> Delete this size</Button><Button onClick={() => onOpenChange(false)}>Done</Button></div>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
