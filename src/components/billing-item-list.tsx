import { useEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";

/** Keep suggestions outside the invoice flow and its horizontal scroll container. */
export function BillingItemList({ anchor, highlighted, children, wide = false, id, header, footer }: { anchor: RefObject<HTMLInputElement | null>; highlighted: number; children: ReactNode; wide?: boolean; id?: string; /** Fixed lines above and below the scrolling options. */ header?: ReactNode; footer?: ReactNode }) {
  const framed = !!(header || footer);
  const list = useRef<HTMLUListElement>(null);
  const [position, setPosition] = useState<{ left: number; top: number; width: number; maxHeight: number } | null>(null);
  useEffect(() => {
    const place = () => {
      const input = anchor.current;
      if (!input) return;
      const rect = (input.closest("[data-search-box]") ?? input).getBoundingClientRect();
      const viewport = window.visualViewport;
      const bottom = (viewport?.offsetTop ?? 0) + (viewport?.height ?? window.innerHeight);
      const width = Math.min(wide ? 760 : 450, window.innerWidth - 24);
      const left = Math.max(12, Math.min(rect.left, window.innerWidth - width - 12));
      const top = rect.bottom + 4;
      const below = bottom - top - 12;
      if (below < 120 && rect.top > 80) {
        input.scrollIntoView({ block: "center", inline: "nearest" });
      }
      const maxHeight = Math.max(48, Math.min(framed ? 440 : 320, below));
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
  }, [anchor, wide, framed]);
  useEffect(() => {
    const panel = list.current;
    const selected = panel?.querySelector<HTMLElement>('[aria-selected="true"]');
    if (!panel || !selected) return;
    if (selected.offsetTop < panel.scrollTop) panel.scrollTop = selected.offsetTop;
    else if (selected.offsetTop + selected.offsetHeight > panel.scrollTop + panel.clientHeight) panel.scrollTop = selected.offsetTop + selected.offsetHeight - panel.clientHeight;
  }, [highlighted, children, position?.maxHeight]);
  if (!position) return null;
  if (framed) return createPortal(
    <div style={position} onMouseDown={(e) => e.preventDefault()} className="fixed z-50 flex flex-col overflow-hidden rounded-xl border border-border bg-popover text-popover-foreground shadow-2xl ring-1 ring-primary/20">
      {header}
      <ul ref={list} id={id} role="listbox" className="relative min-h-0 flex-1 overflow-y-auto overscroll-contain p-1.5">{children}</ul>
      {footer}
    </div>, document.body);
  return createPortal(<ul ref={list} id={id} role="listbox" style={position} className="fixed z-50 overflow-y-auto overscroll-contain rounded-sm border border-border bg-popover p-1 text-popover-foreground shadow-lg">{children}</ul>, document.body);
}