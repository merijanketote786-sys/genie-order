import { createFileRoute } from "@tanstack/react-router";
import { AppShell } from "@/components/app-shell";
import { StockTransfer } from "@/components/stock-transfer/stock-transfer";

export const Route = createFileRoute("/_authenticated/stock-transfer")({
  head: () => ({ meta: [
    { title: "Stock Transfer — HBPOS" },
    { name: "description", content: "Move stock between your stores, godowns and firms, and follow every transfer order." },
    { property: "og:title", content: "Stock Transfer — HBPOS" },
    { property: "og:description", content: "Move stock between stores and godowns with a record of every transfer." },
    { property: "og:type", content: "website" }, { name: "twitter:card", content: "summary" },
  ] }),
  component: () => <AppShell title="Stock transfer" subtitle="Move stock between stores and godowns" active="/pos" wide><StockTransfer /></AppShell>,
});
