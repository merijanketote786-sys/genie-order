import { useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { saveFollowUp } from "@/lib/courier-crm.functions";
import { errText, field } from "./parts";

/** Staff note and "remind me on" date of one parcel. Only the shop sees these. */
export function FollowUpForm({ row, onSaved }: { row: { id: string; staff_note: string | null; follow_up_on: string | null }; onSaved: () => void }) {
  const save = useServerFn(saveFollowUp);
  const [note, setNote] = useState(row.staff_note ?? "");
  const [on, setOn] = useState(row.follow_up_on ?? "");
  const [busy, setBusy] = useState(false);
  const same = note.trim() === (row.staff_note ?? "") && on === (row.follow_up_on ?? "");
  return (
    <form className="space-y-2" onSubmit={(e) => { e.preventDefault(); setBusy(true); save({ data: { id: row.id, note: note.trim(), followUpOn: on || null } }).then(() => { toast.success("Note saved"); onSaved(); }).catch((x) => toast.error(errText(x))).finally(() => setBusy(false)); }}>
      <label className="block text-xs text-muted-foreground">Shop note (the customer does not see it)<textarea className={`${field} h-auto min-h-16 py-2 sm:h-auto`} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Customer will receive on Friday" /></label>
      <div className="flex items-end gap-2"><label className="min-w-0 flex-1 text-xs text-muted-foreground">Remind on<input type="date" className={field} value={on} onChange={(e) => setOn(e.target.value)} /></label><Button type="submit" variant="outline" disabled={busy || same}>{busy ? "Saving…" : "Save note"}</Button></div>
    </form>
  );
}
