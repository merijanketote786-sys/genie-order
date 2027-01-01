/**
 * Pure ZPL helpers: turn a rendered label bitmap into a ZPL II job that Zebra
 * printers (LP 2844-Z, GK/GC/ZD series…) print directly over USB — no driver,
 * no browser print dialog. Kept free of DOM/USB code so it stays testable.
 */

/** mm → printer dots at the given dpi. */
export function mmToDots(mm: number, dpi: number): number {
  return Math.max(1, Math.round((mm * dpi) / 25.4));
}

/**
 * Pack RGBA pixels into 1-bit rows (1 = black), MSB first, as ZPL ^GF expects.
 * Transparent pixels count as white; a pixel is black when its luminance is
 * below `threshold` (0–255).
 */
export function packMonochrome(
  rgba: ArrayLike<number>,
  width: number,
  height: number,
  threshold = 160,
): { bytesPerRow: number; data: Uint8Array } {
  const bytesPerRow = Math.ceil(width / 8);
  const data = new Uint8Array(bytesPerRow * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      const a = (rgba[i + 3] ?? 255) / 255;
      // Composite on white so transparent areas never print.
      const r = (rgba[i] ?? 255) * a + 255 * (1 - a);
      const g = (rgba[i + 1] ?? 255) * a + 255 * (1 - a);
      const b = (rgba[i + 2] ?? 255) * a + 255 * (1 - a);
      const lum = 0.299 * r + 0.587 * g + 0.114 * b;
      if (lum < threshold) data[y * bytesPerRow + (x >> 3)] |= 0x80 >> (x & 7);
    }
  }
  return { bytesPerRow, data };
}

function toHex(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i < bytes.length; i++) out += bytes[i]!.toString(16).padStart(2, "0");
  return out.toUpperCase();
}

/** One ZPL label: full-size graphic at the origin, printed `copies` times. */
export function zplLabel(opts: {
  widthDots: number;
  heightDots: number;
  bytesPerRow: number;
  data: Uint8Array;
  copies?: number;
}): string {
  const copies = Math.max(1, Math.min(9999, Math.floor(opts.copies ?? 1)));
  const total = opts.data.length;
  return (
    `^XA^PW${opts.widthDots}^LL${opts.heightDots}^LH0,0` +
    `^FO0,0^GFA,${total},${total},${opts.bytesPerRow},${toHex(opts.data)}^FS` +
    `^PQ${copies},0,1,Y^XZ\n`
  );
}

/** The same label for printers that speak TSPL (TSC, most Xprinter): a 0 bit is black there. */
export function tsplLabel(opts: { widthMm: number; heightMm: number; gapMm: number; heightDots: number; bytesPerRow: number; data: Uint8Array; copies?: number }): Uint8Array {
  const copies = Math.max(1, Math.min(9999, Math.floor(opts.copies ?? 1)));
  const text = (t: string) => new TextEncoder().encode(t);
  const head = text(`SIZE ${opts.widthMm} mm,${opts.heightMm} mm\r\nGAP ${opts.gapMm} mm,0 mm\r\nDIRECTION 1\r\nREFERENCE 0,0\r\nCLS\r\nBITMAP 0,0,${opts.bytesPerRow},${opts.heightDots},0,`);
  const tail = text(`\r\nPRINT 1,${copies}\r\n`);
  const out = new Uint8Array(head.length + opts.data.length + tail.length);
  out.set(head);
  opts.data.forEach((b, i) => { out[head.length + i] = ~b & 0xff; });
  out.set(tail, head.length + opts.data.length);
  return out;
}
