import { getPath, resolveCfg, setPath, type PosConfig } from "@/lib/pos-config";

export type SettingChange = { path: string; from: unknown; to: unknown };

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

function walk(a: unknown, b: unknown, at: string, out: string[]) {
  if (isObj(a) || isObj(b)) {
    const ka = isObj(a) ? a : {}, kb = isObj(b) ? b : {};
    for (const k of new Set([...Object.keys(ka), ...Object.keys(kb)])) walk(ka[k], kb[k], at ? `${at}.${k}` : k, out);
  } else if (!same(a, b)) out.push(at);
}

/**
 * Settings that differ in effect. A value that was never saved counts as its default, so turning a switch
 * off and on again is no change. Printers are saved on their own and are left out.
 */
export function settingChanges(saved: PosConfig, draft: PosConfig, def: (path: string) => unknown = () => undefined): SettingChange[] {
  const paths: string[] = [];
  walk(saved, draft, "", paths);
  const a = resolveCfg(saved), b = resolveCfg(draft);
  return paths.filter((p) => !/^printer(s|Defaults)(\.|$)/.test(p)).map((path) => ({
    path,
    from: getPath(saved, path) ?? getPath(a, path) ?? def(path),
    to: getPath(draft, path) ?? getPath(b, path) ?? def(path),
  })).filter((c) => !same(c.from === "" ? null : c.from, c.to === "" ? null : c.to));
}

/** Puts the unsaved changes on top of settings that were saved elsewhere meanwhile (another device, the printers list). */
export function rebaseSettings(saved: PosConfig, draft: PosConfig, next: PosConfig): PosConfig {
  const paths: string[] = [];
  walk(saved, draft, "", paths);
  return paths.reduce((c, p) => (/^printer(s|Defaults)(\.|$)/.test(p) ? c : setPath(c, p, getPath(draft, p))), next);
}
