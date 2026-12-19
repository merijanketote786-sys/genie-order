/** Pure maths for one manufacturing run; mirrors the pos_manufacture_v2 database function so the screen can preview it. */
export type BatchSplit = { productId: string; qty: number };
export type BatchPlan =
  | { ok: true; yieldQty: number; mainQty: number; splits: BatchSplit[] }
  | { ok: false; error: string };

const r4 = (n: number) => Math.round(n * 10000) / 10000;

/** batchQty = quantity as per the setup calculation; loss = what was not obtained; splits = other products taken from the batch. */
export function batchPlan(batchQty: number, loss: number, splits: BatchSplit[]): BatchPlan {
  if (!(batchQty > 0)) return { ok: false, error: "Enter quantity to manufacture" };
  if (loss < 0 || !Number.isFinite(loss)) return { ok: false, error: "Loss cannot be negative" };
  if (loss >= batchQty) return { ok: false, error: "Loss must be less than the batch quantity" };
  if (splits.some((s) => s.qty < 0 || !Number.isFinite(s.qty))) return { ok: false, error: "Product quantity cannot be negative" };
  const used = splits.filter((s) => s.qty > 0);
  const yieldQty = r4(batchQty - loss);
  const total = r4(used.reduce((s, x) => s + x.qty, 0));
  if (total > yieldQty) return { ok: false, error: "Products add up to more than the actual yield" };
  return { ok: true, yieldQty, mainQty: r4(yieldQty - total), splits: used };
}

/** The whole batch cost is carried by what was actually obtained, so a loss raises the cost per unit. */
export function batchUnitCost(setupCost: number, setupQty: number, batchQty: number, yieldQty: number): number {
  if (!(setupQty > 0) || !(yieldQty > 0)) return 0;
  return Math.round(((setupCost * batchQty) / setupQty / yieldQty) * 100) / 100;
}
