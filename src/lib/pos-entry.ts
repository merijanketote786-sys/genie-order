/**
 * Who skips the public home page: the Windows and Android apps, an installed
 * (home-screen) app, and any browser that is signed in or has signed in before.
 * They go to the POS, which shows the login page when nobody is signed in.
 * Only a browser that has never signed in (new visitors, Google) sees the home page.
 */
export const SHELL_UA = /HBPOSApp|Electron/i;
export const SESSION_KEY = /^sb-.*-auth-token$/;
/** Stays in the browser after sign-out, so a returning user gets the login page, not the home page. */
export const KNOWN_KEY = "hbpos-known-device";

/** The login page logo links to the home page with this, so the home page stays open for everyone. */
export const HOME_PARAM = "home";

export type EntryEnv = { userAgent: string; standalone: boolean; storageKeys: string[]; askedForHome?: boolean };

export function shouldEnterPos(env: EntryEnv): boolean {
  if (env.askedForHome) return false;
  if (SHELL_UA.test(env.userAgent) || env.standalone) return true;
  return env.storageKeys.some((k) => k === KNOWN_KEY || SESSION_KEY.test(k));
}

/** Browser-only: remember that someone has signed in on this browser. */
export function markKnownDevice(): void {
  try { localStorage.setItem(KNOWN_KEY, "1"); } catch { /* storage blocked */ }
}

/** Browser-only: reads the values shouldEnterPos needs. */
export function readEntryEnv(): EntryEnv {
  const storageKeys: string[] = [];
  try {
    for (let i = 0; i < localStorage.length; i++) storageKeys.push(localStorage.key(i) ?? "");
  } catch { /* storage blocked */ }
  let standalone = false;
  try { standalone = window.matchMedia("(display-mode: standalone)").matches; } catch { /* ignore */ }
  let askedForHome = false;
  try { askedForHome = new URLSearchParams(window.location.search).has(HOME_PARAM); } catch { /* ignore */ }
  return { userAgent: navigator.userAgent, standalone, storageKeys, askedForHome };
}

/**
 * Runs before the page paints: hides the home page for people who are about to be
 * sent into the POS, so they never see it flash. The page itself does the move
 * without a new page request, so it also works with no internet. Unhides after 4s
 * as a safety net.
 */
export const POS_ENTRY_SCRIPT = `(function(){try{if(/[?&]${HOME_PARAM}(=|&|$)/.test(location.search))return;var e=${SHELL_UA.toString()}.test(navigator.userAgent||"");if(!e&&window.matchMedia)e=window.matchMedia("(display-mode: standalone)").matches;if(!e)for(var i=0;i<localStorage.length;i++){var k=localStorage.key(i)||"";if(k===${JSON.stringify(KNOWN_KEY)}||${SESSION_KEY.toString()}.test(k)){e=true;break}}if(e){var d=document.documentElement;d.style.visibility="hidden";setTimeout(function(){d.style.visibility=""},4000)}}catch(_){}})();`;
