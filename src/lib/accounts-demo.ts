import { useSyncExternalStore } from "react";
import { z } from "zod";
import Papa from "papaparse";
import { demoUsers } from "./admin-demo";
import { getPlans } from "./plan-store";

export const accountDraftSchema = z.object({
  identifier: z.string().trim().regex(/^(?:\+[1-9]\d{6,14}|@[a-zA-Z0-9_]{3,32}|\d{1,20})$/, "Use an international phone (+country code), @username or Telegram ID"),
  name: z.string().trim().min(1).max(100), userId: z.string().max(20), planId: z.string().max(100),
  enabled: z.boolean(), forwarding: z.boolean(), autoReconnect: z.boolean(),
}).strict();
export type AccountDraft = z.infer<typeof accountDraftSchema>;
export type DemoAccount = AccountDraft & { id: string; login: "Logged in" | "Logged out"; session: "Valid" | "Expired" | "Not connected"; verified: boolean; usage: "Idle" | "In Use"; forwarded: number; lastCheck: string };
export type AccountEvent = { id: string; accountId: string; name: string; time: string; event: string };
const names = ["Rahul Account", "Amit Account", "Suresh Account", "Vikash Account", "Manoj Account", "Deepak Account", "Ajay Account", "Neha Account", "Rohit Account", "Pooja Account"];
const initial: DemoAccount[] = names.map((name, i) => ({ id: `ACC-${i + 1}`, identifier: `@DemoAccount${i + 1}`, name, userId: demoUsers[i % 5]?.id ?? "", planId: i % 3 === 0 ? "basic" : "pro", enabled: true, forwarding: true, autoReconnect: false, login: i === 5 ? "Logged out" : "Logged in", session: i === 5 ? "Expired" : "Valid", verified: i !== 8, usage: i === 5 || i === 8 || i === 2 || i === 6 ? "Idle" : "In Use", forwarded: [48560, 32140, 2450, 124560, 12430, 1980, 6780, 21340, 18560, 880][i] ?? 0, lastCheck: "2026-12-01T08:00:00Z" }));
let state: { accounts: DemoAccount[]; events: AccountEvent[] } = { accounts: initial, events: [] };
const serverState = state;
const listeners = new Set<() => void>();
const publish = (next: typeof state) => { state = next; listeners.forEach(fn => fn()); };
export function useAccountsDemo() { return useSyncExternalStore(fn => { listeners.add(fn); return () => { listeners.delete(fn); }; }, () => state, () => serverState); }
export function getAccountsDemo() { return state; }
export function accountStatus(account: DemoAccount) { return !account.enabled ? "Disabled" : account.login === "Logged out" || account.session === "Expired" ? "Expired" : !account.verified ? "Unverified" : "Active"; }
export function accountCanForward(account: DemoAccount) { return account.enabled && account.forwarding && account.verified && account.login === "Logged in" && account.session === "Valid"; }
function validateDraft(input: AccountDraft) {
  const draft = accountDraftSchema.parse(input);
  if (draft.userId && !demoUsers.some(u => u.id === draft.userId && !u.banned)) throw new Error("Select an available sample user");
  if (draft.planId && !getPlans().some(p => p.id === draft.planId && p.active)) throw new Error("Select an active plan");
  return draft;
}
function event(account: DemoAccount, text: string): AccountEvent { return { id: crypto.randomUUID(), accountId: account.id, name: account.name, time: new Date().toISOString(), event: text }; }
function newAccount(draft: AccountDraft): DemoAccount { return { ...draft, id: crypto.randomUUID(), login: "Logged out", session: "Not connected", verified: false, usage: "Idle", forwarded: 0, lastCheck: "" }; }
export function addDemoAccounts(inputs: AccountDraft[]) {
  if (!inputs.length || inputs.length > 500) throw new Error("Add between 1 and 500 metadata records at a time");
  const drafts = inputs.map(validateDraft);
  const keys = drafts.map(d => d.identifier.toLowerCase());
  if (new Set(keys).size !== keys.length || state.accounts.some(a => keys.includes(a.identifier.toLowerCase()))) throw new Error("Duplicate account identifier");
  const added = drafts.map(newAccount);
  publish({ accounts: [...state.accounts, ...added], events: [...added.map(a => event(a, "Sample metadata added — Telegram login not connected")), ...state.events] });
  return added;
}
export function saveDemoAccount(id: string, input: AccountDraft) {
  const draft = validateDraft(input); const old = state.accounts.find(a => a.id === id);
  if (!old) throw new Error("Account no longer exists");
  if (state.accounts.some(a => a.id !== id && a.identifier.toLowerCase() === draft.identifier.toLowerCase())) throw new Error("Duplicate account identifier");
  // An edited identity cannot inherit the previous identity's sample login or verification status.
  const next = { ...old, ...draft, ...(old.identifier.toLowerCase() !== draft.identifier.toLowerCase() ? { login: "Logged out" as const, session: "Not connected" as const, verified: false, usage: "Idle" as const, forwarded: 0, lastCheck: "" } : {}), ...(!draft.enabled || !draft.forwarding ? { usage: "Idle" as const } : {}) };
  publish({ accounts: state.accounts.map(a => a.id === id ? next : a), events: [event(next, "Sample account settings updated"), ...state.events] });
}
export function patchDemoAccounts(ids: string[], patch: Partial<Pick<AccountDraft, "enabled" | "forwarding" | "autoReconnect" | "planId" | "userId">>) {
  if (!ids.length || ids.some(id => !state.accounts.some(a => a.id === id))) throw new Error("Select existing accounts");
  const updated = state.accounts.map(a => ids.includes(a.id) ? { ...a, ...validateDraft({ identifier: a.identifier, name: a.name, userId: a.userId, planId: a.planId, enabled: a.enabled, forwarding: a.forwarding, autoReconnect: a.autoReconnect, ...patch }), ...((patch.enabled === false || patch.forwarding === false) ? { usage: "Idle" as const } : {}) } : a);
  publish({ accounts: updated, events: [...updated.filter(a => ids.includes(a.id)).map(a => event(a, "Bulk sample settings updated")), ...state.events] });
}
export function deleteDemoAccounts(ids: string[]) {
  const removed = state.accounts.filter(a => ids.includes(a.id));
  publish({ accounts: state.accounts.filter(a => !ids.includes(a.id)), events: [...removed.map(a => event(a, "Sample account deleted — no Telegram logout performed")), ...state.events] });
}
export function checkDemoAccounts(ids: string[]) {
  const selected = state.accounts.filter(a => ids.includes(a.id));
  publish({ ...state, events: [...selected.map(a => event(a, "Local sample status reviewed — Telegram session check unavailable")), ...state.events] });
  return selected.length;
}
export function accountCsv(accounts: DemoAccount[]) {
  return Papa.unparse(accounts.map(a => ({ identifier: a.identifier, name: a.name, userId: a.userId, planId: a.planId, enabled: a.enabled, forwarding: a.forwarding, autoReconnect: a.autoReconnect })), { columns: ["identifier", "name", "userId", "planId", "enabled", "forwarding", "autoReconnect"], escapeFormulae: true });
}
export function importAccountCsv(text: string) {
  if (text.length > 1000000) throw new Error("CSV must be under 1 MB");
  const result = Papa.parse<Record<string, string>>(text, { header: true, skipEmptyLines: "greedy" });
  const fields = ["identifier", "name", "userId", "planId", "enabled", "forwarding", "autoReconnect"];
  if (result.errors.length || result.meta.fields?.length !== fields.length || fields.some(f => !result.meta.fields?.includes(f))) throw new Error("Use the metadata CSV template; credentials and session files are not accepted");
  const bool = (v: string | undefined) => { if (v !== "true" && v !== "false") throw new Error("CSV boolean values must be true or false"); return v === "true"; };
  return addDemoAccounts(result.data.map(r => ({ identifier: (r['identifier'] ?? "").replace(/^'(?=[+@])/, ""), name: (r['name'] ?? "").replace(/^'(?=[=+@\-])/, ""), userId: r['userId'] ?? "", planId: r['planId'] ?? "", enabled: bool(r['enabled']), forwarding: bool(r['forwarding']), autoReconnect: bool(r['autoReconnect']) })));
}
export function parseMultipleAccounts(text: string, defaults: Omit<AccountDraft, "identifier" | "name">) {
  if (text.length > 50000) throw new Error("Account list is too large");
  return text.split(/\r?\n/).map(s => s.trim()).filter(Boolean).map(identifier => ({ ...defaults, identifier, name: identifier }));
}
export function resetAccountsDemo() { publish({ accounts: initial, events: [] }); }