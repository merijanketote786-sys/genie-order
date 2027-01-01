/**
 * Editing a saved invoice or purchase writes a new record and cancels the old one. This gives the new record (and the
 * money already paid on it) the old one's date, so an edit never moves a bill to today. Returns the date the record now has.
 * The edit itself is already saved, so a failure here must not look like a failed save.
 */
export async function keepEditDate(supabase: any, kind: "sale" | "purchase", newId: string, oldId: string): Promise<string | undefined> {
  const { data, error } = await supabase.rpc("pos_keep_edit_date", { _kind: kind, _new: newId, _old: oldId });
  if (!error && data) return data as string;
  if (error) console.error("pos_keep_edit_date", error);
  const { data: row } = await supabase.from(kind === "sale" ? "pos_sales" : "purchases").select("created_at").eq("id", newId).maybeSingle();
  return (row?.created_at as string | undefined) ?? undefined;
}
