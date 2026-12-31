import { LegalPage } from "@/components/legal-page";
import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/terms")({
  head: () => ({ meta: [{ title: "Terms of use — HB POS" }, { name: "description", content: "The terms for using HB POS." }] }),
  component: () => <LegalPage title="Terms of use" updated="31 December 2026" sections={[
    ["Using HB POS", "HB POS is software for running a shop: billing, stock, parties and accounts. Use it only for lawful business, and keep your password and PIN private. You are responsible for what is done through your account and your staff's accounts."],
    ["Your data", "The data you enter is yours. You are responsible for its accuracy, including prices, taxes and balances. Our privacy policy explains what is stored."],
    ["Backups", "HB POS offers backup downloads and an optional automatic backup to your own Google Drive. Check from time to time that your backups are being made, and keep the Drive account safe, because the files hold your shop's data."],
    ["Service", "We work to keep HB POS running, but it can be interrupted by maintenance, internet problems or the services it depends on."],
  ]} />,
});
