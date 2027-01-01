import { useCallback, useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { getMyLabelSettings, saveMyLabelSettings } from "@/lib/label-settings.functions";
import { defaultConfig, syncActiveLayout, type LabelConfig } from "@/lib/label-settings";

const KEY = ["my-label-settings", "pos"];
export type SaveState = "saved" | "saving" | "failed";

/** The user's label designs and sticker sizes. Every change saves by itself a moment later and can be undone. */
export function useLabelConfig() {
  const qc = useQueryClient();
  const load = useServerFn(getMyLabelSettings);
  const store = useServerFn(saveMyLabelSettings);
  const q = useQuery({ queryKey: KEY, queryFn: () => load({ data: { scope: "pos" } }), staleTime: 5 * 60_000 });
  const [config, setConfig] = useState<LabelConfig>(defaultConfig);
  const [state, setState] = useState<SaveState>("saved");
  const past = useRef<LabelConfig[]>([]);
  const [steps, setSteps] = useState(0);
  const now = useRef(config);
  const unsaved = useRef(false);
  const timer = useRef(0);
  const lastEdit = useRef(0);
  const ready = !!q.data;

  useEffect(() => {
    // A late answer from the server must not wipe what was just changed here.
    if (!q.data?.config || unsaved.current) return;
    now.current = q.data.config;
    setConfig(q.data.config);
  }, [q.data]);

  const save = useCallback(async () => {
    window.clearTimeout(timer.current);
    if (!unsaved.current) return;
    const sent = now.current;
    const next = syncActiveLayout(sent);
    setState("saving");
    // The cache is kept on the device, so update it too; otherwise a reload shows the old design.
    qc.setQueryData(KEY, { config: next });
    try {
      const res = await store({ data: { scope: "pos", config: next } });
      if (!res.ok) throw new Error(res.message);
      if (now.current === sent) { unsaved.current = false; setState("saved"); }
    } catch {
      setState("failed");
      toast.error("Could not save the label design", { id: "label-save", action: { label: "Try again", onClick: () => void save() } });
    }
  }, [qc, store]);

  const put = useCallback((next: LabelConfig) => {
    now.current = next;
    unsaved.current = true;
    setConfig(next);
    setState("saving");
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => void save(), 800);
  }, [save]);

  const change = useCallback((fn: (c: LabelConfig) => LabelConfig) => {
    if (!ready) { toast.error("Your label designs are still loading"); return; }
    const before = now.current;
    const next = fn(before);
    if (next === before) return;
    // One drag or one typed word is one step back, not fifty.
    const t = Date.now();
    if (t - lastEdit.current > 700) { past.current = [...past.current.slice(-49), before]; setSteps(past.current.length); }
    lastEdit.current = t;
    put(next);
  }, [put, ready]);

  const undo = useCallback(() => {
    const back = past.current.pop();
    if (!back) return;
    setSteps(past.current.length);
    lastEdit.current = 0;
    put(back);
  }, [put]);

  // Leaving the page saves at once.
  useEffect(() => () => { void save(); }, [save]);

  return { config, change, undo, canUndo: steps > 0, state, ready, error: q.isError && !q.data, retry: () => void q.refetch() };
}
