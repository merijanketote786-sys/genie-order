import { describe, expect, it } from "bun:test";
import { resolveCfg } from "./pos-config";

describe("billing screen switches", () => {
  it("shows Online rates and credit tax until the shop turns them off", () => {
    const cfg = resolveCfg({});
    expect(cfg.pos.showOnlineRates).toBe(true);
    expect(cfg.pos.showCreditTax).toBe(true);
  });
  it("hides each switch independently when turned off in settings", () => {
    expect(resolveCfg({ pos: { showOnlineRates: false } }).pos).toMatchObject({ showOnlineRates: false, showCreditTax: true });
    expect(resolveCfg({ pos: { showCreditTax: false } }).pos).toMatchObject({ showOnlineRates: true, showCreditTax: false });
  });
});
