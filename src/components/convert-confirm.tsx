import { useCallback, useRef, useState } from "react";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { Button } from "@/components/ui/button";

/** Per-bill confirm popup shown before an estimate is converted into an invoice. */
export function useConvertConfirm() {
  const [num, setNum] = useState<string | null>(null);
  const resolver = useRef<((ok: boolean) => void) | null>(null);
  const ask = useCallback((estimateNo: string) => new Promise<boolean>((res) => { resolver.current = res; setNum(estimateNo); }), []);
  const done = (ok: boolean) => { resolver.current?.(ok); resolver.current = null; setNum(null); };
  const element = (
    <DialogPrimitive.Root open={num !== null} onOpenChange={(o) => { if (!o) done(false); }}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 z-[100] flex items-center justify-center bg-foreground/40 p-4">
          <DialogPrimitive.Content className="w-full max-w-sm rounded-lg border bg-background p-5 shadow-lg">
            <DialogPrimitive.Title className="text-base font-semibold">Convert estimate to invoice?</DialogPrimitive.Title>
            <DialogPrimitive.Description className="mt-3 rounded-md border border-destructive/40 bg-destructive/10 p-3 text-sm font-medium text-destructive">
              Warning: after saving, estimate {num} will become an invoice and will be removed from the Estimates list. Only the invoice will remain.
            </DialogPrimitive.Description>
            <div className="mt-5 flex justify-end gap-2">
              <Button variant="outline" onClick={() => done(false)}>Cancel</Button>
              <Button variant="destructive" autoFocus onClick={() => done(true)}>Confirm</Button>
            </div>
          </DialogPrimitive.Content>
        </DialogPrimitive.Overlay>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
  return [ask, element] as const;
}
