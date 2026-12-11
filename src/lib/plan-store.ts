import { useSyncExternalStore } from "react";
import { z } from "zod";

// Sample plan catalogue shared by the Admin Plans Manager and the Mini App Plans page.
// In-memory only: edits show instantly across pages but reset on reload until a backend is connected.
export const featureNames = ["High Speed Forwarding", "Multi Account Support", "Scheduler / Auto Forward", "No Ads", "Priority Support"] as const;
export const planSchema = z.object({
  id: z.string().min(1),
  name: z.string().trim().min(1, "Plan name is required").max(40),
  price: z.number().int("Price must be whole rupees").min(0).max(1000000),
  validity: z.number().int().min(1, "Validity must be at least 1 day").max(3650),
  daily: z.number().int().min(0).max(100000000),
  groups: z.number().int().min(0).max(100000000),
  accounts: z.number().int().min(0).max(1000000),
  features: z.array(z.enum(featureNames)),
  active: z.boolean(),
  subscribers: z.number().int().min(0),
});
export type Plan = z.infer<typeof planSchema>;
export const UNLIMITED = 100000000;
const initial: Plan[] = [
  { id: "free", name: "Free", price: 0, validity: 3650, daily: 50, groups: 10, accounts: 1, features: [], active: true, subscribers: 9612 },
  { id: "basic", name: "Basic", price: 199, validity: 30, daily: 300, groups: 1000, accounts: 5, features: ["High Speed Forwarding", "Multi Account Support", "Scheduler / Auto Forward"], active: true, subscribers: 684 },
  { id: "pro", name: "Pro", price: 499, validity: 30, daily: 1000, groups: UNLIMITED, accounts: 50, features: ["High Speed Forwarding", "Multi Account Support", "Scheduler / Auto Forward", "No Ads"], active: true, subscribers: 1256 },
  { id: "ultra", name: "Ultra", price: 999, validity: 30, daily: 5000, groups: UNLIMITED, accounts: 1000000, features: [...featureNames], active: true, subscribers: 906 },
];
export type HistoryEntry = { id: string; text: string; time: string };
let plans: Plan[] = initial;
let history: HistoryEntry[] = [{ id: "h0", text: "Sample plans loaded", time: "01 Dec 2026" }];
const listeners = new Set<() => void>();
const emit = () => listeners.forEach(l => l());
const subscribe = (l: () => void) => { listeners.add(l); return () => listeners.delete(l); };
const log = (text: string) => { history = [{ id: crypto.randomUUID(), text, time: new Date().toLocaleString("en-IN") }, ...history]; };

export function usePlans() { return useSyncExternalStore(subscribe, () => plans, () => initial); }
export function usePlanHistory() { return useSyncExternalStore(subscribe, () => history, () => history); }
export function getPlans() { return plans; }

/** Create or update a plan; throws ZodError for invalid data or Error for a duplicate name. */
export function savePlan(input: Plan) {
  const plan = planSchema.parse(input);
  if (plans.some(p => p.id !== plan.id && p.name.toLowerCase() === plan.name.toLowerCase())) throw new Error("A plan with this name already exists");
  const old = plans.find(p => p.id === plan.id);
  plans = old ? plans.map(p => p.id === plan.id ? plan : p) : [...plans, plan];
  log(old ? (old.price !== plan.price ? `${plan.name}: price ₹${old.price} → ₹${plan.price}` : `${plan.name} edited`) : `${plan.name} created (₹${plan.price})`);
  emit();
}
export function deletePlans(ids: string[]) { const gone = plans.filter(p => ids.includes(p.id)); plans = plans.filter(p => !ids.includes(p.id)); gone.forEach(p => log(`${p.name} deleted`)); emit(); }
export function setPlansActive(ids: string[], active: boolean) { plans = plans.map(p => ids.includes(p.id) ? { ...p, active } : p); log(`${ids.length} plan(s) ${active ? "activated" : "deactivated"}`); emit(); }
export function duplicatePlan(id: string) { const p = plans.find(x => x.id === id); if (!p) return; let n = `${p.name} Copy`; while (plans.some(x => x.name === n)) n += "+"; savePlan({ ...p, id: crypto.randomUUID(), name: n, subscribers: 0, active: false }); }
export function planRevenue(list: Plan[]) { return list.reduce((s, p) => s + p.price * p.subscribers, 0); }
export const fmtLimit = (n: number) => n >= UNLIMITED || n >= 1000000 ? "Unlimited" : n.toLocaleString("en-IN");
export function resetPlanStore() { plans = initial; history = []; emit(); }
