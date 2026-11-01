import type { DbProduct } from "@/lib/products.functions";
import { commit, db, now, type OfflineProduct } from "./store";

type Arg<T> = { data: T } | undefined;
const num = (v: unknown) => (v == null || v === "" ? null : Number(v));

export async function getProducts() {
  const products = db().products.map((r): DbProduct => {
    const customSale = num(r.custom_sale_price);
    const customP100 = num(r.custom_p100_price);
    const customP250 = num(r.custom_p250_price);
    const customP500 = num(r.custom_p500_price);
    return {
      name: r.name,
      unit: r.unit,
      p100: customP100 ?? num(r.p100_staff_price),
      p250: customP250 ?? num(r.p250_staff_price),
      p500: customP500 ?? num(r.p500_staff_price),
      sale: customSale ?? num(r.sale_price),
      stock: num(r.stock),
      customSale,
      customP100,
      customP250,
      customP500,
    };
  });
  return { ok: true, products };
}

type PriceInput = { name: string; sale?: number | null; p100?: number | null; p250?: number | null; p500?: number | null };

function applyPrices(item: PriceInput) {
  const row = db().products.find((p) => p.name === item.name);
  if (!row) return false;
  row.custom_sale_price = item.sale ?? null;
  row.custom_p100_price = item.p100 ?? null;
  row.custom_p250_price = item.p250 ?? null;
  row.custom_p500_price = item.p500 ?? null;
  return true;
}

export async function saveProductPrices(arg: Arg<PriceInput>) {
  const ok = applyPrices(arg!.data);
  commit();
  return ok ? { ok: true, message: "Saved" } : { ok: false, message: "Product not found" };
}

export async function saveProductPricesBulk(arg: Arg<{ items: PriceInput[] }>) {
  let saved = 0;
  let failed = 0;
  for (const item of arg!.data.items) (applyPrices(item) ? saved++ : failed++);
  commit();
  return {
    ok: failed === 0,
    saved,
    failed,
    message: failed === 0 ? `${saved} products saved` : `${saved} saved, ${failed} failed`,
  };
}


export type { DbProduct };
