/**
 * Who skips the public home page and goes straight into the POS:
 * the Windows and Android apps, an installed (home-screen) app, and any device
 * that already holds a sign-in. Everyone else (new visitors, Google) sees the home page.
 */
export const SHELL_UA = /HBPOSApp|Electron/i;
export const SESSION_KEY = /^sb-.*-auth-token$/;

export type EntryEnv = { userAgent: string; standalone: boolean; storageKeys: string[] };

export function shouldEnterPos(env: EntryEnv): boolean {
  if (SHELL_UA.test(env.userAgent)) return true;
  if (env.standalone) return true;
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
export const POS_ENTRY_SCRIPT = `(function(){try{var e=${SHELL_UA.toString()}.test(navigator.userAgent||"");if(!e&&window.matchMedia)e=window.matchMedia("(display-mode: standalone)").matches;if(!e)for(var i=0;i<localStorage.length;i++){if(${SESSION_KEY.toString()}.test(localStorage.key(i)||"")){e=true;break}}if(e){var d=document.documentElement;d.style.visibility="hidden";setTimeout(function(){d.style.visibility=""},4000)}}catch(_){}})();`;
