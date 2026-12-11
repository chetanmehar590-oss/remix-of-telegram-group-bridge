import { describe, it, expect, beforeEach } from "vitest";
import { savePlan, getPlans, deletePlans, setPlansActive, planRevenue, resetPlanStore } from "./plan-store";
describe("Plan manager rules", () => {
  beforeEach(() => resetPlanStore());
  it("changing Pro price from 499 to 599 updates the shared plan list", () => {
    const pro = getPlans().find(p => p.id === "pro")!;
    savePlan({ ...pro, price: 599 });
    expect(getPlans().find(p => p.id === "pro")!.price).toBe(599);
  });
  it("rejects duplicate names, negative prices and zero validity", () => {
    const pro = getPlans().find(p => p.id === "pro")!;
    expect(() => savePlan({ ...pro, id: "x", name: "pro" })).toThrow();
    expect(() => savePlan({ ...pro, price: -1 })).toThrow();
    expect(() => savePlan({ ...pro, validity: 0 })).toThrow();
  });
  it("deactivate and delete", () => {
    setPlansActive(["basic"], false); expect(getPlans().find(p => p.id === "basic")!.active).toBe(false);
    deletePlans(["basic"]); expect(getPlans().some(p => p.id === "basic")).toBe(false);
  });
  it("revenue is price × subscribers", () => expect(planRevenue([{ ...getPlans()[1]!, price: 100, subscribers: 3 }])).toBe(300));
});
