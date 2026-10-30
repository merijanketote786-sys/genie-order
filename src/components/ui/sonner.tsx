import { useEffect } from "react";
import { Toaster as Sonner } from "sonner";

type ToasterProps = React.ComponentProps<typeof Sonner>;

/**
 * iPhone Safari keeps `position: fixed` elements on the layout viewport: when the keyboard is open
 * (or the page is pinch-zoomed) the visible area scrolls away and top notifications end up hidden.
 * We publish the visible area's top edge as --vv-top so notifications always sit inside what the user sees.
 */
function useVisualViewportTop() {
  useEffect(() => {
    const vv = typeof window !== "undefined" ? window.visualViewport : null;
    if (!vv) return;
    const root = document.documentElement;
    let raf = 0;
    const update = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => root.style.setProperty("--vv-top", `${Math.max(0, Math.round(vv.offsetTop))}px`));
    };
    update();
    vv.addEventListener("resize", update);
    vv.addEventListener("scroll", update);
    return () => {
      cancelAnimationFrame(raf);
      vv.removeEventListener("resize", update);
      vv.removeEventListener("scroll", update);
      root.style.removeProperty("--vv-top");
    };
  }, []);
}

const Toaster = ({ ...props }: ToasterProps) => {
  useVisualViewportTop();
  return (
    <Sonner
      className="toaster group"
      // Show each notification fully, one under another, instead of a squeezed/scaled stack
      // (the scaled stack looks blurred and hides text on phones).
      expand
      visibleToasts={3}
      closeButton
      // Below the notch / Dynamic Island / status bar and inside the visible area on iPhone.
      mobileOffset={{
        top: "calc(var(--vv-top, 0px) + env(safe-area-inset-top, 0px) + 10px)",
        bottom: "calc(env(safe-area-inset-bottom, 0px) + 12px)",
        left: "12px",
        right: "12px",
      }}
      offset={{ top: "calc(var(--vv-top, 0px) + env(safe-area-inset-top, 0px) + 16px)" }}
      toastOptions={{
        classNames: {
          toast:
            "group toast hb-toast group-[.toaster]:bg-background group-[.toaster]:text-foreground group-[.toaster]:border-border group-[.toaster]:shadow-lg",
          description: "group-[.toast]:text-muted-foreground",
          actionButton: "group-[.toast]:bg-primary group-[.toast]:text-primary-foreground",
          cancelButton: "group-[.toast]:bg-muted group-[.toast]:text-muted-foreground",
        },
      }}
      {...props}
    />
  );
};

export { Toaster };
