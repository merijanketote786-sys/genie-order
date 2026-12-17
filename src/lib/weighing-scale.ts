/** Reads a weight from a USB / serial weighing scale in the browser (Web Serial: Chrome or Edge on a computer). */
export type ScaleReading = { weight: number; unit: "kg" | "g" | "lb" };

/** Scales send lines such as "ST,GS,+  1.250kg" or "  0.482 kg"; the last number on the line is the weight. */
export function parseScaleReading(text: string): ScaleReading | null {
  const line = text.split(/[\r\n]+/).map((s) => s.trim()).filter(Boolean).pop();
  if (!line) return null;
  const all = [...line.matchAll(/([+-]?)\s*(\d+(?:\.\d+)?)\s*(kg|g|lb)?/gi)];
  const m = all[all.length - 1];
  if (!m || m[1] === "-") return null;
  const weight = Number(m[2]);
  const u = (m[3] ?? "kg").toLowerCase();
  if (!Number.isFinite(weight)) return null;
  return { weight, unit: u === "g" ? "g" : u === "lb" ? "lb" : "kg" };
}

type SerialPortLike = {
  open: (o: { baudRate: number }) => Promise<void>;
  close: () => Promise<void>;
  readable: ReadableStream<Uint8Array> | null;
};
type SerialLike = { requestPort: () => Promise<SerialPortLike> };

const serialOf = (): SerialLike | undefined => (typeof navigator === "undefined" ? undefined : (navigator as unknown as { serial?: SerialLike }).serial);

export const scaleSupported = () => !!serialOf();

/** Asks the cashier to pick the scale, then reports every reading until the returned function is called. */
export async function connectScale(onReading: (r: ScaleReading) => void, onLost: () => void, baudRate = 9600): Promise<() => Promise<void>> {
  const serial = serialOf();
  if (!serial) throw new Error("This browser cannot connect to a weighing scale. Use Chrome or Edge on a computer.");
  const port = await serial.requestPort();
  await port.open({ baudRate });
  const reader = port.readable?.getReader();
  if (!reader) { await port.close(); throw new Error("The scale did not open for reading"); }
  let stopped = false;
  void (async () => {
    const dec = new TextDecoder();
    let buf = "";
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += dec.decode(value, { stream: true });
        const cut = Math.max(buf.lastIndexOf("\n"), buf.lastIndexOf("\r"));
        // Some scales never send a line end: read what has arrived once it is long enough.
        const ready = cut >= 0 ? buf.slice(0, cut) : buf.length > 48 ? buf : "";
        if (!ready) continue;
        buf = cut >= 0 ? buf.slice(cut + 1) : "";
        const r = parseScaleReading(ready);
        if (r) onReading(r);
      }
    } catch { /* cable pulled or port closed */ }
    try { reader.releaseLock(); await port.close(); } catch { /* already closed */ }
    if (!stopped) onLost();
  })();
  return async () => { stopped = true; try { await reader.cancel(); } catch { /* already closed */ } };
}
