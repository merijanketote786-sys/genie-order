import { lazy, Suspense } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { usePrintCenter } from "@/components/print-center";
import { GuardedPopup } from "@/components/side-work";
import { EmbeddedShell } from "@/components/app-shell";
import { closeTxEdit, refreshTxLists, useTxEditTarget } from "@/lib/tx-edit";
import type { PrintDoc } from "@/lib/print/render";

const PosPage = lazy(() => import("@/routes/_authenticated/pos").then((m) => ({ default: m.PosPage })));
const PurchasesPage = lazy(() => import("@/routes/_authenticated/purchases").then((m) => ({ default: m.PurchasesPage })));

/** Opens Billing or Purchases on one saved document, over whatever screen is showing. The app shell loads it on the first edit. */
export function TxEditHost() {
  const target = useTxEditTarget();
  const qc = useQueryClient();
  const pc = usePrintCenter();
  const close = () => { closeTxEdit(); refreshTxLists(qc); };
  const saved = (doc?: PrintDoc) => { close(); if (doc) pc.preview(doc); };
  return (
    <>
      <GuardedPopup open={!!target} title={target ? `Edit ${target.number}` : ""} onClose={close}>
        {target ? (
          <EmbeddedShell.Provider value={true}>
            <Suspense fallback={<p className="p-6 text-center text-sm text-muted-foreground">Opening…</p>}>
              {target.kind === "sale" ? <PosPage key={target.id} onSaved={saved} /> : <div className="p-3"><PurchasesPage key={target.id} embedded editDocId={target.id} onSaved={saved} /></div>}
            </Suspense>
          </EmbeddedShell.Provider>
        ) : null}
      </GuardedPopup>
      {pc.node}
    </>
  );
}
