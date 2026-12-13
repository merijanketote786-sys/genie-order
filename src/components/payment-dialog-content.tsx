import { useEffect, useRef, type ComponentProps } from "react";
import { DialogContent } from "@/components/ui/dialog";
import { cn } from "@/lib/utils";

/** Keeps payment actions in the visible area when the mobile keyboard opens. */
export function PaymentDialogContent({ open, className, ...props }: ComponentProps<typeof DialogContent> & { open: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const viewport = window.visualViewport;
    const fit = () => {
      const height = viewport?.height ?? window.innerHeight;
      ref.current?.style.setProperty("--payment-view-height", `${height}px`);
      ref.current?.style.setProperty("--payment-view-center", `${(viewport?.offsetTop ?? 0) + height / 2}px`);
    };
    fit();
    viewport?.addEventListener("resize", fit);
    viewport?.addEventListener("scroll", fit);
    window.addEventListener("resize", fit);
    return () => {
      viewport?.removeEventListener("resize", fit);
      viewport?.removeEventListener("scroll", fit);
      window.removeEventListener("resize", fit);
    };
  }, [open]);
  return <DialogContent ref={ref} className={cn("payment-dialog", className)} {...props} />;
}