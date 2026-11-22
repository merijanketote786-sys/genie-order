/**
 * Safety net for a frozen screen: popups and menus lock the page (pointer-events: none,
 * scroll lock, inert) while open. If a popup is removed abruptly (item deleted, list refreshed,
 * native confirm, fast navigation) the lock can stay behind and nothing is clickable until the
 * app restarts. When no popup is open any more, this clears the leftover locks.
 */
const OPEN_POPUP = '[role="dialog"]:not([data-state="closed"]), [role="alertdialog"]:not([data-state="closed"]), [role="menu"][data-state="open"], [data-radix-popper-content-wrapper], .app-popup';

/** True when the page is locked but nothing that justifies the lock is on screen. */
export function isStuck(locked: boolean, openPopups: number): boolean {
  return locked && openPopups === 0;
}

function visibleCount(): number {
  let n = 0;
  document.querySelectorAll<HTMLElement>(OPEN_POPUP).forEach((el) => { if (el.isConnected && el.getClientRects().length) n++; });
  return n;
}

function locked(): boolean {
  const b = document.body;
  return b.style.pointerEvents === "none" || b.hasAttribute("data-scroll-locked") || document.querySelector("body > [inert], body > [aria-hidden='true'][data-aria-hidden]") != null;
}

function unlock() {
  const b = document.body;
  if (b.style.pointerEvents === "none") b.style.pointerEvents = "";
  b.removeAttribute("data-scroll-locked");
  b.style.removeProperty("overflow");
  document.querySelectorAll<HTMLElement>("body > [inert]").forEach((el) => el.removeAttribute("inert"));
  document.querySelectorAll<HTMLElement>("body > [data-aria-hidden]").forEach((el) => { el.removeAttribute("aria-hidden"); el.removeAttribute("data-aria-hidden"); });
}

export function startUnfreezeWatch(): () => void {
  let timer: number | undefined;
  const check = () => {
    window.clearTimeout(timer);
    // wait for close animations to finish before deciding
    timer = window.setTimeout(() => { if (isStuck(locked(), visibleCount())) unlock(); }, 400);
  };
  const mo = new MutationObserver(check);
  mo.observe(document.body, { attributes: true, attributeFilter: ["style", "data-scroll-locked"], childList: true });
  const onDown = () => { if (isStuck(locked(), visibleCount())) unlock(); };
  window.addEventListener("pointerdown", onDown, true);
  window.addEventListener("focus", check);
  const iv = window.setInterval(check, 3000);
  return () => { mo.disconnect(); window.clearTimeout(timer); window.clearInterval(iv); window.removeEventListener("pointerdown", onDown, true); window.removeEventListener("focus", check); };
}
