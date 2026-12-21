export type ModuleAccess = { pos?: boolean; workspace?: boolean };

/** Workspace has been removed: every app page belongs to POS except the Admin and Super Admin panels. */
export function routeModule(pathname: string): "pos" | "workspace" | "shared" {
  const path = pathname.replace(/\/+$/, "") || "/";
  if (path === "/admin" || path === "/super-admin") return "shared";
  return "pos";
}

export function moduleEntryAllowed(pathname: string, access: ModuleAccess): boolean {
  return routeModule(pathname) === "shared" || access.pos !== false;
}

export function moduleRedirect(_pathname: string, _access: ModuleAccess): "/pos-dashboard" | null {
  return null;
}

export function applyModuleMarkers<T extends ModuleAccess>(access: T, markers: string[]): T {
  return {
    ...access,
    pos: access.pos !== false && !markers.includes("!pos"),
    workspace: access.workspace !== false && !markers.includes("!ws"),
  };
}

/** How long saved access data may open pages instantly while a fresh check runs in the background. */
export const ACCESS_CACHE_FRESH_MS = 10 * 60_000;

/**
 * Gate stays open once access data is known; a failed background refetch must not unmount the page.
 * Recently saved access opens pages instantly; the background check still redirects if access was revoked.
 */
export function accessGateReady(hasData: boolean, offline: boolean, fetchedAfterMount: boolean, dataAgeMs = Infinity): boolean {
  return hasData && (offline || fetchedAfterMount || dataAgeMs <= ACCESS_CACHE_FRESH_MS);
}
