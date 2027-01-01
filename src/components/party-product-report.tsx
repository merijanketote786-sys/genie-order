import { useState } from "react";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { ArrowDownLeft, ArrowUpRight } from "lucide-react";
import { ReportView } from "@/routes/_authenticated/reports";
import { useCloseOnTxEdit } from "@/lib/tx-edit";
import type { Party } from "@/components/party-browser";

export function PartyProductReport({ party, onClose }: { party: Party; onClose: () => void }) {
  useCloseOnTxEdit(onClose);
  const [direction, setDirection] = useState<"sale" | "purchase">(party.customerId ? "sale" : "purchase");
  const partyId = direction === "sale" ? party.customerId : party.supplierId;
  return <Dialog open onOpenChange={open => { if (!open) onClose(); }}>
    <DialogContent className="max-w-5xl" aria-describedby={undefined}>
      <DialogTitle className="pr-10 leading-normal tracking-normal">Product activity — {party.name}</DialogTitle>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant={direction === "sale" ? "default" : "outline"} disabled={!party.customerId} onClick={() => setDirection("sale")}><ArrowUpRight />Sold to party</Button>
        <Button size="sm" variant={direction === "purchase" ? "default" : "outline"} disabled={!party.supplierId} onClick={() => setDirection("purchase")}><ArrowDownLeft />Purchased from party</Button>
      </div>
      {partyId && <ReportView key={`${direction}-${partyId}`} id={direction === "sale" ? "party-top-sales" : "party-top-purchases"} initialParty={`${direction === "sale" ? "c" : "s"}:${partyId}`} onBack={onClose} />}
    </DialogContent>
  </Dialog>;
}