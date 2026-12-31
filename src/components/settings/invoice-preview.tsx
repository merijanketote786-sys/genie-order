import { useEffect, useMemo, useRef, useState } from "react";
import { sampleDoc } from "@/components/settings/sections";
import { SettingsCard } from "@/components/settings/ui";
import { FORMAT_LABEL, resolveCfg, type PaperFormat, type PosConfig } from "@/lib/pos-config";
import { renderPrint } from "@/lib/print/render";

const PX_PER_MM = 96 / 25.4;

/** Live invoice preview — current (unsaved) settings se turant render hota hai. */
export function LivePreview({ draft }: { draft: PosConfig }) {
  const cfg = useMemo(() => resolveCfg(draft), [draft]);
  const [format, setFormat] = useState<PaperFormat>(cfg.printing.defaults.sale);
  // Another design was picked: show its paper.
  useEffect(() => setFormat(cfg.printing.defaults.sale), [cfg.printing.defaults.sale]);
  const [html, setHtml] = useState("");
  const [spec, setSpec] = useState({ widthMm: 80, heightMm: null as number | null });
  const boxRef = useRef<HTMLDivElement>(null);
  const frameRef = useRef<HTMLIFrameElement>(null);
  const [scale, setScale] = useState(1);
  const [frameH, setFrameH] = useState(600);

  useEffect(() => {
    let live = true;
    const t = setTimeout(() => {
      renderPrint(sampleDoc(), cfg, { format, template: cfg.printing.templates[format], copies: 1 })
        .then((r) => { if (live) { setHtml(r.html); setSpec(r.spec); } })
        .catch(() => null);
    }, 150);
    return () => { live = false; clearTimeout(t); };
  }, [cfg, format]);

  useEffect(() => {
    const el = boxRef.current;
    if (!el) return;
    const fit = () => setScale(Math.min(1, (el.clientWidth - 16) / (spec.widthMm * PX_PER_MM)));
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    return () => ro.disconnect();
  }, [spec]);

  return (
    <SettingsCard flush title="Live preview" hint="Sample bill with your unsaved changes" action={
      <select className="h-9 rounded-md border border-border bg-background px-2 text-xs" value={format} onChange={(e) => setFormat(e.target.value as PaperFormat)} aria-label="Preview paper size">
        {(Object.keys(FORMAT_LABEL) as PaperFormat[]).map((f) => <option key={f} value={f}>{FORMAT_LABEL[f]}</option>)}
      </select>}>
      <div ref={boxRef} className="max-h-[70dvh] overflow-auto bg-muted p-2">
        <div className="mx-auto bg-background shadow" style={{ width: spec.widthMm * PX_PER_MM * scale, height: (spec.heightMm ? spec.heightMm * PX_PER_MM : frameH) * scale, overflow: "hidden" }}>
          {html ? (
            <iframe
              ref={frameRef}
              title="Live invoice preview"
              srcDoc={html}
              style={{ width: spec.widthMm * PX_PER_MM, height: spec.heightMm ? spec.heightMm * PX_PER_MM : frameH, border: 0, transform: `scale(${scale})`, transformOrigin: "0 0", background: "#fff" }}
              onLoad={() => { const h = frameRef.current?.contentDocument?.body?.scrollHeight; if (h && !spec.heightMm) setFrameH(h + 4); }}
            />
          ) : <div className="grid h-32 place-items-center text-xs text-muted-foreground">Loading preview…</div>}
        </div>
      </div>
    </SettingsCard>
  );
}
