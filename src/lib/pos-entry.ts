/**
 * Who skips the public home page and goes straight into the POS:
 * only the Windows and Android apps and an installed (home-screen) app.
 * A normal browser always shows the home page, signed in or not.
 */
export const SHELL_UA = /HBPOSApp|Electron/i;
export const SESSION_KEY = /^sb-.*-auth-token$/;

export type EntryEnv = { userAgent: string; standalone: boolean; storageKeys: string[] };

export function shouldEnterPos(env: EntryEnv): boolean {
  return SHELL_UA.test(env.userAgent) || env.standalone;
}

/** True when this browser holds a saved sign-in, so the home page can offer "Open POS". */
export function hasSavedSignIn(env: EntryEnv): boolean {
  return env.storageKeys.some((k) => SESSION_KEY.test(k));
}

/** Browser-only: reads the values shouldEnterPos needs. */
export function readEntryEnv(): EntryEnv {
  const storageKeys: string[] = [];
  try {
    for (let i = 0; i < localStorage.length; i++) storageKeys.push(localStorage.key(i) ?? "");
  } catch { /* storage blocked */ }
  let standalone = false;
  try { standalone = window.matchMedia("(display-mode: standalone)").matches; } catch { /* ignore */ }
  return { userAgent: navigator.userAgent, standalone, storageKeys };
}

/**
 * Runs before the page paints: hides the home page for people who are about to be
 * sent into the POS, so they never see it flash. The page itself does the move
 * without a new page request, so it also works with no internet. Unhides after 4s
 * as a safety net.
 */
export const POS_ENTRY_SCRIPT = `(function(){try{var e=${SHELL_UA.toString()}.test(navigator.userAgent||"");if(!e&&window.matchMedia)e=window.matchMedia("(display-mode: standalone)").matches;if(e){var d=document.documentElement;d.style.visibility="hidden";setTimeout(function(){d.style.visibility=""},4000)}}catch(_){}})();`;
