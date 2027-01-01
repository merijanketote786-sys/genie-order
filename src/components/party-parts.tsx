// Small shared pieces of the Parties screens.
import { rs } from "@/components/pos-subnav";
import { SIDE_LABEL, sideOf } from "@/lib/party-balance";
import { cn } from "@/lib/utils";

/** 16px text on phones: smaller inputs make iPhones zoom the page. */
export const partyInput = "mt-1 h-11 w-full min-w-0 rounded-lg border border-border bg-background px-3 text-base text-foreground outline-none focus:border-primary disabled:opacity-60 sm:text-sm";

export const toneOf = (balance: number) => ({ receive: "text-success", pay: "text-destructive", settled: "text-muted-foreground" })[sideOf(balance)];

export function PartyAvatar({ name, className }: { name: string; className?: string }) {
  const words = name.trim().split(/\s+/).filter((w) => /^[\p{L}\p{N}]/u.test(w));
  const text = ((words[0] ? [...words[0]][0] : "?") + (words[1] ? [...words[1]][0] : "")).toUpperCase();
  return <span aria-hidden className={cn("grid size-9 shrink-0 place-items-center rounded-full bg-sidebar text-xs font-bold text-sidebar-foreground", className)}>{text}</span>;
}

/** A balance with its side in words, never by colour alone. */
export function Amount({ value, className }: { value: number; className?: string }) {
  return (
    <span className={cn("block", className)}>
      <span className={cn("block text-sm font-bold tabular-nums", toneOf(value))}>{rs(Math.abs(value))}</span>
      <span className="block text-[11px] text-muted-foreground">{SIDE_LABEL[sideOf(value)]}</span>
    </span>
  );
}
