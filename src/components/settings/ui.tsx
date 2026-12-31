import { useEffect, useId, useState, type ReactNode } from "react";
import { AlertTriangle, Undo2 } from "lucide-react";
import { Switch } from "@/components/ui/switch";
import { cn } from "@/lib/utils";
import type { Field } from "@/components/settings/schema";

export const inp = "h-10 w-full rounded-md border border-border bg-background px-3 text-sm text-foreground outline-none focus:border-primary disabled:opacity-60";

/** One card of related settings. */
export function SettingsCard({ title, hint, action, children, flush, id }: { title: string; hint?: string; action?: ReactNode; children: ReactNode; flush?: boolean; id?: string }) {
  return (
    <section id={id} className="min-w-0 overflow-hidden rounded-xl border border-border bg-card" aria-label={title}>
      <header className="flex flex-wrap items-center gap-2 border-b border-border px-4 py-3">
        <div className="min-w-0 flex-1 basis-48">
          <h3 className="text-sm font-bold text-foreground">{title}</h3>
          {hint ? <p className="text-xs text-muted-foreground">{hint}</p> : null}
        </div>
        {action}
      </header>
      <div className={flush ? "" : "p-4"}>{children}</div>
    </section>
  );
}

/** Label and help on the left, control on the right (below it on a phone unless it is small). */
export function SettingRow({ label, help, htmlFor, danger, changed, onUndo, inline, wide, children }: {
  label: ReactNode; help?: ReactNode; htmlFor?: string; danger?: boolean; changed?: boolean; onUndo?: () => void; inline?: boolean; wide?: boolean; children: ReactNode;
}) {
  return (
    <div className={cn("relative flex gap-x-6 gap-y-2 px-4 py-3", inline ? "items-center" : wide ? "flex-col" : "flex-col sm:flex-row sm:items-center")}>
      {changed ? <span className="absolute inset-y-2 left-0 w-1 rounded-r-full bg-primary" aria-hidden="true" /> : null}
      <div className="min-w-0 flex-1">
        <label htmlFor={htmlFor} className={cn("text-sm font-medium text-foreground", inline && "cursor-pointer")}>
          {label}{danger ? <AlertTriangle className="ml-1.5 inline size-3.5 align-[-2px] text-destructive" aria-label="Asks before saving" /> : null}
        </label>
        {help ? <p className="text-xs text-muted-foreground">{help}</p> : null}
        {changed && onUndo ? <button type="button" onClick={onUndo} className="mt-0.5 flex items-center gap-1 text-xs font-semibold text-foreground underline underline-offset-2"><Undo2 className="size-3" /> Undo change</button> : null}
      </div>
      <div className={cn(inline ? "shrink-0" : wide ? "w-full" : "w-full sm:w-64 sm:shrink-0")}>{children}</div>
    </div>
  );
}

/** A few short choices side by side. */
export function Segment({ value, options, onChange, disabled, label }: { value: string; options: { v: string; l: string }[]; onChange: (v: string) => void; disabled?: boolean; label: string }) {
  return (
    <div role="radiogroup" aria-label={label} className="flex w-full gap-1 rounded-lg bg-muted p-1">
      {options.map((o) => (
        <button key={o.v} type="button" role="radio" aria-checked={value === o.v} disabled={disabled} onClick={() => onChange(o.v)}
          className={cn("min-h-8 flex-1 rounded-md px-2 text-xs font-semibold disabled:opacity-60", value === o.v ? "bg-card text-foreground shadow-sm ring-1 ring-border" : "text-muted-foreground hover:text-foreground")}>{o.l}</button>
      ))}
    </div>
  );
}

/** Keeps what is being typed ("1." or an empty box) and corrects it to the allowed range when the box is left. */
export function NumberBox({ id, value, min = -1e9, max = 1e9, whole, nullable, disabled, placeholder, label, className, onChange }: {
  id?: string; value: number | null | undefined; min?: number; max?: number; whole?: boolean; nullable?: boolean; disabled?: boolean; placeholder?: string; label?: string; className?: string; onChange: (v: number | null | undefined) => void;
}) {
  const shown = value == null ? "" : String(value);
  const [text, setText] = useState(shown);
  useEffect(() => { setText((t) => (t.trim() !== "" && Number(t) === value ? t : shown)); }, [shown, value]);
  const fit = (n: number) => Math.min(max, Math.max(min, whole ? Math.round(n) : n));
  return (
    <input id={id} aria-label={label} className={cn(inp, "tabular-nums", className)} disabled={disabled} inputMode={whole ? "numeric" : "decimal"} value={text} placeholder={placeholder}
      onChange={(e) => {
        const t = e.target.value;
        if (!/^-?\d*\.?\d*$/.test(t)) return;
        setText(t);
        if (t.trim() === "") { if (nullable) onChange(null); return; }
        const n = Number(t);
        if (Number.isFinite(n) && fit(n) === n) onChange(n);
      }}
      onBlur={() => {
        if (text.trim() === "") { if (!nullable) { setText(shown); onChange(undefined); } return; }
        const n = Number(text);
        if (!Number.isFinite(n)) return setText(shown);
        setText(String(fit(n)));
        if (fit(n) !== value) onChange(fit(n));
      }} />
  );
}

/** One setting from the schema. */
export function SettingField({ f, value, disabled, changed, onChange, onUndo, place }: { f: Field; value: unknown; disabled: boolean; changed: boolean; onChange: (v: unknown) => void; onUndo: () => void; place?: string }) {
  const id = useId();
  const help = place ? <>{place}{f.help ? ` · ${f.help}` : ""}</> : f.help;
  const row = { label: f.label, help, htmlFor: id, danger: !!f.danger, changed, onUndo };
  if (f.type === "bool") return <SettingRow {...row} inline><Switch id={id} checked={!!value} disabled={disabled} onCheckedChange={onChange} /></SettingRow>;
  let control: ReactNode;
  if (f.segment) {
    const options = f.options ?? Array.from({ length: (f.max ?? 3) - (f.min ?? 0) + 1 }, (_, i) => ({ v: String((f.min ?? 0) + i), l: String((f.min ?? 0) + i) }));
    control = <Segment label={f.label} value={String(value ?? "")} options={options} disabled={disabled} onChange={(v) => onChange(f.type === "number" ? Number(v) : v)} />;
  } else if (f.type === "select") control = <select id={id} className={inp} disabled={disabled} value={String(value ?? "")} onChange={(e) => onChange(e.target.value)}>{f.options!.map((o) => <option key={o.v} value={o.v}>{o.l}</option>)}</select>;
  else if (f.type === "textarea") control = <textarea id={id} className={cn(inp, "h-24 py-2")} disabled={disabled} value={String(value ?? "")} placeholder={f.placeholder} maxLength={1000} onChange={(e) => onChange(e.target.value)} />;
  else if (f.type === "number") control = (
    <div className="flex items-center gap-2">
      <NumberBox id={id} value={value as number | null | undefined} min={f.min} max={f.max} whole={f.step === 1} nullable={f.nullable} disabled={disabled} placeholder={f.placeholder} onChange={onChange} />
      {f.suffix ? <span className="text-sm text-muted-foreground">{f.suffix}</span> : null}
    </div>
  );
  else control = <input id={id} className={inp} disabled={disabled} value={String(value ?? "")} placeholder={f.placeholder} maxLength={200} onChange={(e) => onChange(e.target.value)} />;
  return <SettingRow {...row} wide={f.wide}>{control}</SettingRow>;
}

/** Small on/off tile for long lists. */
export function ToggleTile({ label, checked, disabled, onChange }: { label: string; checked: boolean; disabled?: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="flex min-h-11 cursor-pointer items-center justify-between gap-3 rounded-lg border border-border px-3 py-1.5 text-sm text-foreground">
      <span className="min-w-0">{label}</span>
      <Switch checked={checked} disabled={disabled} onCheckedChange={onChange} />
    </label>
  );
}
