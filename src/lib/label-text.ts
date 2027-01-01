/** Real width of label text, for "fits" checks and letters that shrink to fit. */
import type { LabelField } from "./label-settings";

let ctx: CanvasRenderingContext2D | null = null;
/** Width in mm of one line at the field's own letter size. */
export function textWidthMm(text: string, f: LabelField, fontPt = f.fontPt): number {
  if (typeof document === "undefined") return 0;
  ctx ??= document.createElement("canvas").getContext("2d");
  if (!ctx) return 0;
  // Measured large and scaled down: small letters are rounded by the browser.
  ctx.font = `${f.italic ? "italic " : ""}${f.bold ? "700 " : ""}100px ${f.fontFamily}`;
  return (ctx.measureText(f.uppercase ? text.toUpperCase() : text).width / 100) * fontPt * (25.4 / 72);
}
export const MIN_FIT_PT = 4;
/** Letter size that fits the width (never below 4 pt, which nobody can read). */
export function fitPt(f: LabelField, widthMm: number): number {
  if (!f.fit || widthMm <= f.widthMm || widthMm <= 0) return f.fontPt;
  return Math.max(Math.min(MIN_FIT_PT, f.fontPt), Math.floor(f.fontPt * (f.widthMm / widthMm) * 0.985 * 10) / 10);
}
/** True when part of the text will not print. */
export function textCut(text: string, f: LabelField): boolean {
  if (!text) return false;
  const pt = fitPt(f, textWidthMm(text, f));
  return textWidthMm(text, f, pt) > f.widthMm * 1.005;
}
