import { useEffect, useState, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, Monitor, Printer, Store, Usb } from "lucide-react";
import { toast } from "sonner";
import { usePosAccess } from "@/components/pos-access";
import { Segment } from "@/components/settings/ui";
import { Button, buttonVariants } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { WindowsDownloadButton } from "@/components/windows-download";
import { pf } from "@/lib/plan-gate";
import { permissionAwareError } from "@/lib/pos-errors";
import { savePrinters } from "@/lib/print-admin.functions";
import type { DevicePrinters, LabelChoice } from "@/lib/print/device-printers";
import { printBridge, type BridgePrinter } from "@/lib/print/dispatch";
import { shopLabelPrinter, withShopLabelPrinter, type LabelOutput } from "@/lib/print/label-output";
import { guessPreset, printerStatus } from "@/lib/print/printer-setup";
import { chromeIntentUrl, pickUsbPrinter, printerName, usbBlocker, usbLanguage } from "@/lib/usb-label-printer";
import { cn } from "@/lib/utils";

function Option({ on, icon, title, help, children, onClick }: { on: boolean; icon: ReactNode; title: ReactNode; help: ReactNode; children?: ReactNode; onClick?: () => void }) {
  return (
    <div className={cn("rounded-xl border", on ? "border-primary bg-primary/10" : "border-border")}>
      <button type="button" role="radio" aria-checked={on} onClick={onClick} className="flex min-h-16 w-full items-center gap-3 rounded-xl px-3 py-2 text-left outline-none focus-visible:ring-3 focus-visible:ring-ring/30">
        <span className="grid size-10 shrink-0 place-items-center rounded-lg bg-muted text-foreground [&_svg]:size-5">{icon}</span>
        <span className="min-w-0 flex-1"><span className="block break-words text-sm font-semibold text-foreground">{title}</span><span className="block text-xs text-muted-foreground">{help}</span></span>
        {on ? <CheckCircle2 className="size-5 shrink-0 text-foreground" aria-label="Chosen" /> : null}
      </button>
      {children ? <div className="space-y-2 px-3 pb-3">{children}</div> : null}
    </div>
  );
}

/** The default label printer. Chosen once, used for every print from this device (or the whole shop). */
export function LabelPrinterDialog({ open, onOpenChange, output, dev, setDev, onTest, testing }: {
  open: boolean; onOpenChange: (v: boolean) => void; output: LabelOutput; dev: DevicePrinters; setDev: (label: LabelChoice | undefined) => void; onTest: () => void; testing: boolean;
}) {
  const qc = useQueryClient();
  const { cfg, can } = usePosAccess();
  const allowed = can("manage_printers") || can("settings");
  const bridge = printBridge();
  const [sys, setSys] = useState<BridgePrinter[] | null>(null);
  const [saving, setSaving] = useState(false);
  const shop = shopLabelPrinter(cfg);
  const mine = dev.label;
  const blocker = open ? usbBlocker() : "ok";

  useEffect(() => {
    if (!open || !bridge) return;
    bridge.getPrinters().then(setSys, () => { setSys([]); toast.error("Could not read the printers of this computer"); });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const usb = async () => {
    try {
      const d = await pickUsbPrinter(true);
      setDev({ via: "usb", vendorId: d.vendorId ?? 0, productId: d.productId ?? 0, serial: d.serialNumber || undefined, name: printerName(d), lang: usbLanguage(d) });
    } catch (e) { toast.error(e instanceof Error ? e.message : "Could not reach the USB printer"); }
  };
  const forShop = async (p: BridgePrinter) => {
    setSaving(true);
    try {
      const next = withShopLabelPrinter(cfg, p.name, p.displayName || p.name, `p${Date.now().toString(36)}`);
      if (next.printers.length > 30) throw new Error("The shop already has 30 printers");
      await savePrinters({ data: next });
      await qc.invalidateQueries({ queryKey: ["pos-access"] });
      toast.success(`${p.displayName || p.name} is now the shop's label printer`);
    } catch (e) { toast.error(permissionAwareError(e, "Could not save the printer").message); } finally { setSaving(false); }
  };

  const windows = [...(sys ?? [])].sort((a, b) => Number(guessPreset(b.displayName || b.name).key === "label") - Number(guessPreset(a.displayName || a.name).key === "label"));
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="w-[min(36rem,calc(100%-2rem))] max-w-none p-4 sm:p-6" onEscapeKeyDown={(e) => e.stopPropagation()}>
        <DialogHeader><DialogTitle>Label printer</DialogTitle><DialogDescription>Choose it once. Labels from this device then always go there.</DialogDescription></DialogHeader>
        <div className="space-y-2" role="radiogroup" aria-label="Label printer">
          {shop ? <Option on={!mine} icon={<Store />} title={<>Shop&rsquo;s label printer: {shop.name}</>} help={bridge && shop.deviceName ? "Prints directly" : bridge ? "No Windows printer is chosen for it in Settings, so the print window opens" : "Choose it in the print window"} onClick={() => setDev(undefined)} /> : null}
          {bridge ? windows.map((p) => {
            const on = output.via === "windows" && output.from === "device" && output.deviceName === p.name;
            const st = printerStatus(p.status);
            return (
              <Option key={p.name} on={on} icon={<Printer />} title={p.displayName || p.name} help={`${st.text}. Prints directly, without a window`} onClick={() => setDev({ via: "windows", deviceName: p.name })}>
                {on && allowed && shop?.deviceName !== p.name ? <Button size="sm" variant="outline" disabled={saving} onClick={() => void forShop(p)}><Store /> {saving ? "Saving…" : "Use for the whole shop"}</Button> : null}
              </Option>
            );
          }) : null}
          {bridge && !sys ? <p className="p-3 text-sm text-muted-foreground">Looking for printers…</p> : null}
          <div data-pf={pf("labels", "USB label printing")}>
            <Option on={mine?.via === "usb"} icon={<Usb />} title={mine?.via === "usb" ? mine.name : "USB printer"} help={blocker === "ok" ? (mine?.via === "usb" ? "Prints directly. Tap to choose another." : "For an Android phone with a USB (OTG) cable. Prints directly.") : blocker === "ios" ? "An iPhone cannot use USB printers" : "Works only in Google Chrome"}
              onClick={() => { if (blocker === "android-other-browser") window.location.href = chromeIntentUrl(window.location.href); else if (blocker !== "ok") toast.error(blocker === "ios" ? "An iPhone cannot use USB printers. Use an Android phone or a computer." : "Open this page in Google Chrome to use a USB printer."); else void usb(); }}>
              {mine?.via === "usb" ? (
                <div><Segment label="Printer language" value={mine.lang} options={[{ v: "zpl", l: "Zebra (ZPL)" }, { v: "tspl", l: "TSC, Xprinter (TSPL)" }]} onChange={(v) => setDev({ ...mine, lang: v as "zpl" | "tspl" })} />
                  <p className="mt-1 text-xs text-muted-foreground">Change this if the printer prints strange letters or nothing.</p></div>
              ) : null}
            </Option>
          </div>
          <Option on={output.via === "window" && (mine ? true : !shop)} icon={<Monitor />} title="Ask me in the print window" help={output.hint && mine?.via === "windows" ? `${mine.deviceName} works only in the Windows app` : "You choose the printer there. Chrome remembers the last one."} onClick={() => setDev({ via: "window" })} />
        </div>
        {!bridge ? (
          <div className="rounded-xl bg-muted p-3 text-xs text-muted-foreground">
            <p>A browser may not choose a Windows printer by itself. In the HB POS Windows app you can choose one here and labels print without any window.</p>
            <WindowsDownloadButton hideInApp wrapClassName="mt-2 hidden items-center gap-2 sm:flex" className={buttonVariants({ variant: "outline", size: "sm" })} infoClassName="grid size-9 shrink-0 cursor-pointer place-items-center rounded-md text-muted-foreground hover:bg-card" />
          </div>
        ) : null}
        <div className="flex justify-end gap-2"><Button data-pf={pf("labels", "Barcode label printing")} variant="outline" disabled={testing} onClick={onTest}><Printer /> Print 1 test label</Button><Button onClick={() => onOpenChange(false)}>Done</Button></div>
      </DialogContent>
    </Dialog>
  );
}
