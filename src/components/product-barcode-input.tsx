import { pf } from "@/lib/plan-gate";
import { usePlanOn } from "@/components/plan-gate";
import { useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Barcode } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { posInput } from "@/components/pos-subnav";
import { listInventory } from "@/lib/inventory.functions";
import { nextCodes } from "@/lib/product-codes";

export function ProductBarcodeInput({ value, onChange, existingCodes, disabled = false, className = posInput, label = "Barcode" }: {
  value: string;
  onChange: (code: string) => void;
  existingCodes?: () => string[];
  disabled?: boolean;
  className?: string;
  label?: string;
}) {
  const qc = useQueryClient();
  // Plan switch off: the code can only come from the generate button.
  const typing = usePlanOn()("products", "Custom barcode / item code");
  const running = useRef(false);
  const [busy, setBusy] = useState(false);
  const generate = async () => {
    if (running.current || disabled) return;
    running.current = true;
    setBusy(true);
    try {
      let existing: string[];
      if (existingCodes) existing = existingCodes();
      else {
        const inventory = await qc.fetchQuery({ queryKey: ["inventory"], queryFn: () => listInventory(), staleTime: 0 });
        existing = [...inventory.products, ...inventory.inactive].flatMap((p) => [p.sku, p.barcode]);
      }
      const [code] = nextCodes([...existing, value], 1);
      if (code) onChange(code);
    } catch {
      toast.error("Could not load existing item codes. Try again.");
    } finally {
      running.current = false;
      setBusy(false);
    }
  };
  return (
    <span className="relative block min-w-0 flex-1">
      <input className={`${className} pr-10!`} value={value} onChange={(e) => onChange(e.target.value)} aria-label={label} disabled={disabled} readOnly={!typing} />
      <Button data-pf={pf("products", "Automatic barcode / item code")} type="button" variant="ghost" size="icon-sm" className="absolute right-1 top-1/2 h-8 w-8 -translate-y-1/2 text-primary" aria-label={`Generate barcode and item code${label === "Barcode" ? "" : ` — ${label}`}`} title="Generate barcode and item code" disabled={disabled || busy} onClick={() => void generate()}><Barcode className={busy ? "animate-pulse" : ""} /></Button>
    </span>
  );
}