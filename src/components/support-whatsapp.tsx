import { MessageCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { openWhatsApp } from "@/lib/whatsapp-open";
import { SUPPORT_TEXT, SUPPORT_WHATSAPP } from "@/lib/support";

type Props = {
  label?: string;
  text?: string;
  className?: string;
  size?: "sm" | "default";
  variant?: "outline" | "secondary" | "ghost" | "default";
  iconOnly?: boolean;
};

/** Opens the HB POS super admin's WhatsApp chat straight away, with a ready-made message. */
export function SupportWhatsAppButton({ label = "WhatsApp support", text = SUPPORT_TEXT.help, className, size = "default", variant = "outline", iconOnly }: Props) {
  return (
    <Button
      type="button"
      size={iconOnly ? "icon" : size}
      variant={variant}
      className={className}
      onClick={() => openWhatsApp(SUPPORT_WHATSAPP, text)}
      aria-label={label}
      title={`${label} — ${SUPPORT_WHATSAPP}`}
    >
      <MessageCircle className="size-4 text-success" />
      {iconOnly ? null : label}
    </Button>
  );
}
