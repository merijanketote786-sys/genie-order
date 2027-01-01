import { CircleHelp } from "lucide-react";
import type { GuideFaq } from "@/lib/pos-guide";

/** Answer text, plus numbered steps when the topic has them. */
export function GuideAnswer({ faq }: { faq: GuideFaq }) {
  return (
    <>
      <p className="text-sm leading-7 text-muted-foreground">{faq.answer}</p>
      {faq.steps?.length ? (
        <ol className="mt-2 space-y-2">
          {faq.steps.map((step, n) => <li key={step} className="flex gap-2.5 text-sm leading-6 text-foreground"><span className="mt-0.5 grid size-5 shrink-0 place-items-center rounded-full bg-sidebar text-[11px] font-bold text-sidebar-foreground">{n + 1}</span><span className="min-w-0">{step}</span></li>)}
        </ol>
      ) : null}
    </>
  );
}

/** One question that opens to its answer; used by the Guide page and by the help tab of a screen. */
export function GuideRow({ faq }: { faq: GuideFaq }) {
  return (
    <details className="group py-4">
      <summary className="flex cursor-pointer list-none items-start gap-3 font-medium text-foreground"><CircleHelp className="mt-0.5 size-4 shrink-0 text-primary" /><span className="min-w-0 flex-1">{faq.question}</span><span aria-hidden className="text-muted-foreground group-open:rotate-45">+</span></summary>
      <div className="mt-3 pl-7"><GuideAnswer faq={faq} /></div>
    </details>
  );
}
