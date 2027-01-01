import { useEffect, useState } from "react";
import { Barcode } from "@/components/barcode";
import { codeProblem, renderTemplate, type BarcodeBlock, type LabelField, type LabelValues } from "@/lib/label-settings";
import { fitPt, textWidthMm } from "@/lib/label-text";

const PT_MM = 25.4 / 72;
export type LabelDesign = { fields: LabelField[]; barcode: BarcodeBlock };

function QrCode({ value }: { value: string }) {
  const [src, setSrc] = useState("");
  useEffect(() => {
    let gone = false;
    void import("qrcode").then((m) => m.toString(value, { type: "svg", margin: 0, errorCorrectionLevel: "M" })).then(
      (svg) => { if (!gone) setSrc(svg); },
      () => { if (!gone) setSrc("<svg></svg>"); },
    );
    return () => { gone = true; };
  }, [value]);
  return <div className="label-qr" style={{ height: "100%", width: "100%" }} dangerouslySetInnerHTML={{ __html: src }} />;
}

/** One sticker exactly as it prints. Sizes are in mm, or in screen pixels when `scale` (px per mm) is given. */
export function LabelCard({ design, size, values, scale, className }: { design: LabelDesign; size: { widthMm: number; heightMm: number }; values: LabelValues; scale?: number; className?: string }) {
  const mm = (n: number) => (scale ? `${n * scale}px` : `${n}mm`);
  const pt = (n: number) => (scale ? `${n * PT_MM * scale}px` : `${n}pt`);
  const b = design.barcode;
  const code = values.code.trim();
  const bad = b.enabled && code ? codeProblem(b.format, code) : "";
  return (
    <div className={`label-card ${className ?? ""}`} style={{ position: "relative", overflow: "hidden", background: "#fff", color: "#000", width: mm(size.widthMm), height: mm(size.heightMm) }}>
      {design.fields.filter((f) => f.enabled).map((f) => {
        const text = renderTemplate(f.template, values);
        if (!text) return null;
        return (
          <div key={f.id} style={{
            position: "absolute", left: mm(f.xMm), top: mm(f.yMm), width: mm(f.widthMm),
            fontSize: pt(f.fit ? fitPt(f, textWidthMm(text, f)) : f.fontPt), fontFamily: f.fontFamily, fontWeight: f.bold ? 700 : 400,
            fontStyle: f.italic ? "italic" : "normal", textTransform: f.uppercase ? "uppercase" : "none", textDecoration: f.underline ? "underline" : "none",
            textAlign: f.align, lineHeight: 1.1, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", letterSpacing: "normal",
          }}>{text}</div>
        );
      })}
      {b.enabled && code ? (
        <div className="label-code" data-bad={bad ? "1" : undefined} style={{ position: "absolute", left: mm(b.xMm), top: mm(b.yMm), width: mm(b.widthMm), height: mm(b.heightMm) }}>
          {bad ? <span style={{ display: "block", fontSize: pt(5), lineHeight: 1.1, fontFamily: "Arial, sans-serif" }}>{b.format} {bad}</span>
            : b.format === "QR" ? (
              <div style={{ display: "flex", flexDirection: "column", height: "100%", width: "100%" }}>
                <div style={{ flex: "1 1 0", minHeight: 0 }}><QrCode value={code} /></div>
                {b.showText ? <div style={{ fontSize: pt(b.textPt), lineHeight: 1.15, textAlign: "center", fontFamily: "Arial, sans-serif", whiteSpace: "nowrap", overflow: "hidden" }}>{code}</div> : null}
              </div>
            ) : <Barcode value={code} format={b.format} height={Math.max(10, b.heightMm * 3.78)} moduleWidth={b.moduleWidth} displayValue={b.showText} fontSize={Math.round(b.textPt * 1.6)} />}
        </div>
      ) : null}
    </div>
  );
}
