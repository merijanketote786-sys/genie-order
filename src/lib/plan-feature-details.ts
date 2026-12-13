import { PLAN_FEATURES, featureOn, normalizeOff } from "./plan-features";
import { CORE_FEATURE_SECTIONS, DETAILS, detailKey, type FeatureSection } from "./plan-feature-catalog";
export { CORE_FEATURE_SECTIONS, detailKey, type FeatureSection } from "./plan-feature-catalog";

export const OPTIONAL_FEATURE_SECTIONS: FeatureSection[] = PLAN_FEATURES.map((f) => ({
  key: f.key, label: f.label, optional: true, features: DETAILS[f.key] ?? [],
}));
export const ALL_FEATURE_SECTIONS = [...CORE_FEATURE_SECTIONS, ...OPTIONAL_FEATURE_SECTIONS];
export const FEATURE_DETAIL_COUNT = ALL_FEATURE_SECTIONS.reduce((n, s) => n + s.features.length, 0);

export function detailEnabled(off: unknown, section: FeatureSection, label: string): boolean {
  return (!section.optional || featureOn(off, section.key)) && featureOn(off, detailKey(section.key, label));
}

export function sectionEnabled(off: unknown, section: FeatureSection): boolean {
  return section.features.every((label) => detailEnabled(off, section, label));
}

/** Group changes use the entire catalog, never just the search results. */
export function toggleSection(off: unknown, key: string, enabled: boolean): string[] {
  const section = ALL_FEATURE_SECTIONS.find((s) => s.key === key);
  const current = normalizeOff(off);
  if (!section) return current;
  const keys = section.features.map((f) => detailKey(key, f));
  const cleared = current.filter((k) => k !== key && !keys.includes(k));
  return enabled ? cleared : normalizeOff([...cleared, ...keys, ...(section.optional ? [key] : [])]);
}

/** Re-enable one child of a disabled legacy group without enabling its siblings. */
export function toggleDetail(off: unknown, key: string, enabled: boolean): string[] {
  const section = ALL_FEATURE_SECTIONS.find((s) => s.features.some((f) => detailKey(s.key, f) === key));
  if (!section) return normalizeOff(off);
  let current = normalizeOff(off);
  if (enabled && section.optional && current.includes(section.key)) {
    current = toggleSection(current, section.key, false).filter((k) => k !== section.key);
  }
  return enabled ? current.filter((k) => k !== key) : normalizeOff([...current, key]);
}

export function filterFeatureSections(query: string): FeatureSection[] {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const matches = (text: string) => words.every((word) => text.toLowerCase().includes(word));
  return ALL_FEATURE_SECTIONS.flatMap((s) => {
    const features = matches(s.label) ? s.features : s.features.filter((f) => matches(`${s.label} ${f}`));
    return features.length ? [{ ...s, features }] : [];
  });
}