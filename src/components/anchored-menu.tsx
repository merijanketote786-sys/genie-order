import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { menuPlacement, type MenuPlacement } from "@/lib/menu-placement";

/** Actions menu for a 3-dots button: opens below it, or above it when it would be cut off at the screen end. */
export function AnchoredMenu({ anchor, onClose, className = "w-56", children }: { anchor: DOMRect; onClose: () => void; className?: string; children: React.ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<MenuPlacement | null>(null);
  useLayoutEffect(() => {
    const place = () => setPos(menuPlacement(anchor, ref.current?.scrollHeight ?? 0, window.innerWidth, window.innerHeight));
    place();
    window.addEventListener("resize", place);
    return () => window.removeEventListener("resize", place);
  }, [anchor]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    const onScroll = (e: Event) => { if (!ref.current?.contains(e.target as Node)) onClose(); };
    window.addEventListener("keydown", onKey);
    window.addEventListener("scroll", onScroll, true);
    return () => { window.removeEventListener("keydown", onKey); window.removeEventListener("scroll", onScroll, true); };
  }, [onClose]);
  return (
    <>
      <div className="fixed inset-0 z-40" onClick={onClose} />
      <div
        ref={ref}
        role="menu"
        data-side={pos?.side}
        style={{ top: pos?.top ?? 0, right: pos?.right ?? 0, maxHeight: pos?.maxHeight, visibility: pos ? "visible" : "hidden" }}
        className={`fixed z-50 overflow-y-auto rounded-xl border border-border bg-popover py-1 text-left shadow-xl ${className}`}
      >
        {children}
      </div>
    </>
  );
}
