import { useEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";

/** Keep suggestions outside the invoice flow and its horizontal scroll container. */
export function BillingItemList({ anchor, highlighted, children, wide = false }: { anchor: RefObject<HTMLInputElement | null>; highlighted: number; children: ReactNode; wide?: boolean }) {
  const list = useRef<HTMLUListElement>(null);
  const [position, setPosition] = useState<{ left: number; top: number; width: number; maxHeight: number } | null>(null);
  useEffect(() => {
    const place = () => {
      const input = anchor.current;
      if (!input) return;
      const rect = input.getBoundingClientRect();
      const viewport = window.visualViewport;
      const bottom = (viewport?.offsetTop ?? 0) + (viewport?.height ?? window.innerHeight);
      const width = Math.min(wide ? 760 : 450, window.innerWidth - 24);
      const left = Math.max(12, Math.min(rect.left, window.innerWidth - width - 12));
      const top = rect.bottom + 4;
      const below = bottom - top - 12;
      if (below < 120 && rect.top > 80) {
        input.scrollIntoView({ block: "center", inline: "nearest" });
      }
      const maxHeight = Math.max(48, Math.min(320, below));
      setPosition({ left, width, maxHeight, top });
    };
    place();
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    window.visualViewport?.addEventListener("resize", place);
    return () => {
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
      window.visualViewport?.removeEventListener("resize", place);
    };
  }, [anchor, wide]);
  useEffect(() => {
    const panel = list.current;
    const selected = panel?.querySelector<HTMLElement>('[aria-selected="true"]');
    if (!panel || !selected) return;
    if (selected.offsetTop < panel.scrollTop) panel.scrollTop = selected.offsetTop;
    else if (selected.offsetTop + selected.offsetHeight > panel.scrollTop + panel.clientHeight) panel.scrollTop = selected.offsetTop + selected.offsetHeight - panel.clientHeight;
  }, [highlighted, children, position?.maxHeight]);
  if (!position) return null;
  return createPortal(<ul ref={list} role="listbox" style={position} className="fixed z-50 overflow-y-auto overscroll-contain rounded-sm border border-border bg-popover p-1 text-popover-foreground shadow-lg">{children}</ul>, document.body);
}