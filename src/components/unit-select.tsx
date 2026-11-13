import { usePosUnits, useProductUnits } from "@/lib/pos-catalog";

export function UnitSelect({ value, onChange, className, label }: { value: string; onChange: (v: string) => void; className?: string; group?: string; label?: string }) {
  const { data: mine } = usePosUnits();
  const { data: used } = useProductUnits();
  const myNames = (mine ?? []).map((u) => u.name);
  const myLower = new Set(myNames.map((n) => n.toLowerCase()));
  const usedOnly = (used ?? []).filter((n) => !myLower.has(n.toLowerCase()));
  const known = new Set([...myNames, ...usedOnly].map((n) => n.toLowerCase()));
  return (
    <select className={className} value={value} onChange={(e) => onChange(e.target.value)} aria-label={label ?? "Unit"}>
      {!value ? <option value="">Select unit</option> : null}
      {value && !known.has(value.toLowerCase()) ? <option value={value}>{value}</option> : null}
      {myNames.length ? <optgroup label="My units">{myNames.map((u) => <option key={`m-${u}`} value={u}>{u}</option>)}</optgroup> : null}
      {usedOnly.length ? <optgroup label="Used on items">{usedOnly.map((u) => <option key={`u-${u}`} value={u}>{u}</option>)}</optgroup> : null}
    </select>
  );
}
