import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, History, KeyRound, ShieldCheck, UserRound, Users, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { apiFetch, ApiError } from "@/lib/api-client";
import type { AccountRecord } from "@/lib/backend/accounts";
import type { AuthorizationStatus } from "@/lib/backend/authorization";

type User = {
  telegram_id: number;
  username: string | null;
  first_name: string | null;
  last_name: string | null;
  subscription_id: string;
  subscription_name: string | null;
  role: "owner" | "user";
  authorization_status: AuthorizationStatus;
  authorization_reason: string;
  assigned_accounts: number;
};
type AccountOption = AccountRecord & { assigned: boolean; can_assign: boolean; assignment_reason: string; forwarding_eligibility: string };
type HistoryRow = { id: string; action: string; at: string | null; actor_id: number | null; previous: string | null; status: string | null; account_id: string | null; reason: string };
type Detail = {
  authorization: { status: AuthorizationStatus; role: "owner" | "user"; reason: string };
  history: HistoryRow[];
  assigned: AccountOption[];
  options: AccountOption[];
};
const inputClass = "w-full min-w-0 rounded-md border border-border bg-input/40 px-3 py-2 text-sm outline-hidden focus:border-primary";
const nameOf = (u: User) => [u.first_name, u.last_name].filter(Boolean).join(" ") || (u.username ? `@${u.username}` : `Telegram ${u.telegram_id}`);
const errorOf = (e: unknown) => e instanceof ApiError ? e.message : e instanceof Error ? e.message : "Request failed";
const dateOf = (v: string | null) => v ? new Date(v).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" }) : "—";
const statusClass = (s: AuthorizationStatus) => s === "approved" ? "border-success text-success" : s === "pending" ? "border-gold text-gold" : "border-destructive text-destructive";
const titleCase = (s: string) => s.charAt(0).toUpperCase() + s.slice(1).replaceAll("_", " ");

export function AuthorizationPanel({ users, onChanged }: { users: User[]; onChanged: () => void }) {
  const qc = useQueryClient();
  const normalUsers = users.filter(u => u.role !== "owner");
  const [focusId, setFocusId] = useState<number | null>(null);
  const focus = normalUsers.find(u => u.telegram_id === focusId) ?? normalUsers[0];
  const [assignOpen, setAssignOpen] = useState(false);
  const [draft, setDraft] = useState<Set<string>>(new Set());
  const [reason, setReason] = useState("");
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const detail = useQuery({
    queryKey: ["admin-authorization", focus?.telegram_id],
    enabled: !!focus,
    retry: false,
    queryFn: async () => {
      const id = focus!.telegram_id;
      const [auth, accounts] = await Promise.all([
        apiFetch<{ authorization: Detail["authorization"]; history: HistoryRow[] }>(`/api/admin/users/${id}/authorization`),
        apiFetch<{ assigned: AccountOption[]; options: AccountOption[] }>(`/api/admin/users/${id}/accounts`),
      ]);
      return { authorization: auth.authorization, history: auth.history, assigned: accounts.assigned, options: accounts.options } satisfies Detail;
    },
  });
  useEffect(() => {
    if (assignOpen && detail.data) setDraft(new Set(detail.data.assigned.map(a => a.id)));
  }, [assignOpen, detail.data]);
  const refresh = async () => {
    await Promise.all([
      qc.invalidateQueries({ queryKey: ["admin-authorization"] }),
      qc.invalidateQueries({ queryKey: ["admin-users"] }),
      qc.invalidateQueries({ queryKey: ["admin-user"] }),
    ]);
    onChanged();
  };
  const mutation = useMutation({
    mutationFn: async ({ action, id }: { action: "approve" | "reject" | "revoke"; id: number }) => apiFetch(`/api/admin/users/${id}/authorization`, { method: "POST", body: JSON.stringify({ action, reason: reason.trim() || undefined }) }),
    onSuccess: async (_result, { action, id }) => {
      setError(""); setNotice(`${nameOf(users.find(u => u.telegram_id === id)!)}: ${action} saved and verified in MongoDB`); setReason("");
      await refresh();
    },
    onError: e => { setNotice(""); setError(errorOf(e)); },
  });
  const assignments = useMutation({
    mutationFn: async () => apiFetch<{ verified: boolean; account_ids: string[] }>(`/api/admin/users/${focus!.telegram_id}/accounts`, { method: "PUT", body: JSON.stringify({ account_ids: [...draft] }) }),
    onSuccess: async result => {
      if (!result.verified) throw new Error("MongoDB did not verify the assignments");
      setError(""); setNotice(`Account assignments saved and verified in MongoDB (${result.account_ids.length})`); setAssignOpen(false);
      await refresh();
    },
    onError: e => { setNotice(""); setError(errorOf(e)); },
  });
  const decide = (u: User, action: "approve" | "reject" | "revoke") => {
    if (action !== "approve" && !window.confirm(`${titleCase(action)} authorization for ${nameOf(u)}? Protected Telegram features will be blocked.`)) return;
    setNotice(""); setError(""); mutation.mutate({ action, id: u.telegram_id });
  };
  const counts = Object.fromEntries(["pending", "approved", "rejected", "revoked"].map(s => [s, normalUsers.filter(u => u.authorization_status === s).length]));
  return <section className="min-w-0 space-y-4 rounded-lg border border-primary/60 bg-card/70 p-3" aria-label="Owner Authorization">
    <header className="flex flex-wrap items-center gap-3 border-b border-border pb-3">
      <ShieldCheck className="size-7 shrink-0 text-primary" />
      <div className="min-w-0 flex-1"><h2 className="font-bold">Owner Authorization</h2><p className="text-xs text-muted-foreground">Only the verified Owner can approve users or change Telegram account assignments.</p></div>
      <span className="rounded-md border border-gold px-2 py-1 text-xs text-gold">OWNER ONLY</span>
    </header>
    <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">{(["pending", "approved", "rejected", "revoked"] as const).map(s => <div key={s} className={`rounded-md border bg-input/30 p-3 ${statusClass(s)}`}><p className="text-xs">{titleCase(s)}</p><p className="text-xl font-black">{counts[s] ?? 0}</p></div>)}</div>
    {notice && <p role="status" aria-live="polite" className="rounded-md border border-success/60 bg-card p-3 text-sm text-success">{notice}</p>}
    {error && <p role="alert" className="rounded-md border border-destructive/60 bg-card p-3 text-sm text-destructive">{error}</p>}
    <div className="overflow-x-auto rounded-md border border-border">
      <table className="w-full min-w-[880px] text-left text-xs"><thead><tr className="border-b border-border bg-secondary/60 text-muted-foreground"><th className="p-2">User</th><th>Telegram ID</th><th>Plan</th><th>Role</th><th>Authorization</th><th>Accounts</th><th className="p-2">Owner Actions</th></tr></thead>
        <tbody>{users.map(u => <tr key={u.telegram_id} className={`border-b border-border/60 ${focus?.telegram_id === u.telegram_id ? "bg-primary/10" : ""}`}>
          <td className="p-2"><button type="button" className="text-left" onClick={() => { setFocusId(u.telegram_id); setNotice(""); setError(""); }}><span className="block font-semibold">{nameOf(u)}</span><span className="text-muted-foreground">{u.username ? `@${u.username}` : "No username"}</span></button></td>
          <td>{u.telegram_id}</td><td>{u.subscription_name ?? titleCase(u.subscription_id)}</td><td>{u.role === "owner" ? "Verified Owner" : "User"}</td>
          <td><span className={`inline-block rounded-md border px-2 py-1 ${u.role === "owner" ? "border-gold text-gold" : statusClass(u.authorization_status)}`}>{u.role === "owner" ? "Owner" : titleCase(u.authorization_status)}</span>{u.authorization_reason && <span className="mt-1 block max-w-44 break-words text-muted-foreground">{u.authorization_reason}</span>}</td>
          <td>{u.role === "owner" ? "Own catalogue" : u.assigned_accounts}</td>
          <td className="p-2">{u.role === "owner" ? <span className="text-gold">Only Owner</span> : <div className="flex flex-wrap gap-1">
            <Button size="sm" variant="outline" disabled={u.authorization_status === "approved" || mutation.isPending} onClick={() => decide(u, "approve")}><Check />Approve</Button>
            <Button size="sm" variant="outline" disabled={u.authorization_status !== "pending" || mutation.isPending} onClick={() => decide(u, "reject")}><X />Reject</Button>
            <Button size="sm" variant="outline" disabled={u.authorization_status !== "approved" || mutation.isPending} onClick={() => decide(u, "revoke")}><KeyRound />Revoke</Button>
            <Button size="sm" variant="outline" disabled={u.authorization_status !== "approved"} onClick={() => { setFocusId(u.telegram_id); setAssignOpen(true); setNotice(""); setError(""); }}><Users />Assign</Button>
          </div>}</td>
        </tr>)}</tbody>
      </table>
      {!users.length && <p className="p-6 text-center text-sm text-muted-foreground">No user profiles found</p>}
    </div>
    <label className="block max-w-md text-sm">Reason for Reject / Revoke (optional)<input className={`${inputClass} mt-1`} maxLength={300} value={reason} onChange={e => setReason(e.target.value)} placeholder="Recorded in authorization history" /></label>
    {focus && <div className="grid gap-4 lg:grid-cols-2">
      <section className="rounded-md border border-border p-3"><h3 className="mb-3 flex items-center gap-2 text-sm font-semibold"><UserRound className="size-4" />Assigned Telegram Accounts · {nameOf(focus)}</h3>
        {detail.isPending && <p className="text-sm text-muted-foreground">Loading saved assignments…</p>}{detail.isError && <p role="alert" className="text-sm text-destructive">{errorOf(detail.error)}</p>}
        {detail.data && <div className="space-y-2">{detail.data.assigned.map(a => <div key={a.id} className="rounded-md border border-border bg-input/30 p-2 text-xs"><p className="font-semibold">{a.label || a.telegram_username || "Telegram account"} · {a.phone_masked || "Phone unavailable"}</p><p>{a.connection_status} · {a.forwarding_eligibility}</p><p className="text-muted-foreground">Record …{a.id.slice(-6)}</p></div>)}{!detail.data.assigned.length && <p className="text-sm text-muted-foreground">No Telegram accounts assigned</p>}</div>}
        <Button className="mt-3" size="sm" variant="outline" disabled={focus.authorization_status !== "approved" || !detail.data} onClick={() => setAssignOpen(true)}><Users />Assign Telegram Accounts</Button>
      </section>
      <section className="rounded-md border border-border p-3"><h3 className="mb-3 flex items-center gap-2 text-sm font-semibold"><History className="size-4" />Authorization History · {nameOf(focus)}</h3>
        <div className="max-h-80 space-y-2 overflow-y-auto">{detail.data?.history.map(h => <div key={h.id} className="border-b border-border/60 pb-2 text-xs"><p className="font-semibold">{titleCase(h.action)}</p><p>{h.previous ? `${titleCase(h.previous)} → ` : ""}{titleCase(h.status ?? "recorded")}{h.account_id ? ` · account …${h.account_id.slice(-6)}` : ""}</p><p className="text-muted-foreground">{dateOf(h.at)}{h.reason ? ` · ${h.reason}` : ""}</p></div>)}{detail.data && !detail.data.history.length && <p className="text-sm text-muted-foreground">No authorization decisions or assignment changes recorded</p>}</div>
      </section>
    </div>}
    <Dialog open={assignOpen} onOpenChange={setAssignOpen}><DialogContent className="max-h-[90dvh] w-[calc(100%-2rem)] max-w-2xl overflow-y-auto rounded-lg"><DialogTitle>Assign Telegram Accounts</DialogTitle><DialogDescription>{focus ? `${nameOf(focus)} · Telegram ID ${focus.telegram_id}. Only account assignment fields change; Telegram sessions are preserved.` : "Select a user"}</DialogDescription>
      {detail.data && <div className="space-y-2">{detail.data.options.map(a => <label key={a.id} className={`flex items-start gap-3 rounded-md border p-3 text-xs ${a.can_assign ? "border-border" : "border-destructive/40 opacity-70"}`}><input type="checkbox" className="mt-1" checked={draft.has(a.id)} disabled={!a.can_assign || assignments.isPending} onChange={e => setDraft(prev => { const next = new Set(prev); if (e.target.checked) next.add(a.id); else next.delete(a.id); return next; })} /><span className="min-w-0 flex-1"><span className="block break-words text-sm font-semibold">{a.label || a.telegram_username || "Telegram account"}</span><span className="mt-1 block">{a.phone_masked || "Phone unavailable"} · {a.connection_status} · {a.forwarding_eligibility}</span><span className="mt-1 block text-muted-foreground">Record …{a.id.slice(-6)}{a.assigned_user_id && a.assigned_user_id !== focus?.telegram_id ? ` · currently assigned to ${a.assigned_user_id}` : ""}</span>{a.assignment_reason && <span className="mt-1 block text-destructive">{a.assignment_reason}</span>}</span></label>)}{!detail.data.options.length && <p className="text-sm text-muted-foreground">No Telegram accounts exist yet</p>}</div>}
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      <div className="flex flex-wrap justify-end gap-2"><Button type="button" variant="outline" onClick={() => setAssignOpen(false)}>Cancel</Button><Button type="button" disabled={!focus || assignments.isPending || !detail.data} onClick={() => assignments.mutate()}>{assignments.isPending ? "Saving and verifying…" : `Save ${draft.size} Assignment${draft.size === 1 ? "" : "s"}`}</Button></div>
    </DialogContent></Dialog>
  </section>;
}
