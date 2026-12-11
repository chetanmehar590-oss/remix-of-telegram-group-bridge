import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useState, type ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Database,
  HardDriveDownload,
  History,
  Download,
  Trash2,
  Activity,
  AlertTriangle,
  RotateCcw,
  RefreshCw,
  ShieldCheck,
  Save,
} from "lucide-react";
import { AdminShell } from "@/components/AdminShell";
import { Button } from "@/components/ui/button";
import { apiFetch } from "@/lib/api-client";
import type { DatabaseDashboard, BackupSettings, RestorePreview } from "@/lib/database";
export const Route = createFileRoute("/admin_/database")({
  head: () => ({
    meta: [
      { title: "Database & Backup Manager — Yonic Forward Pro Admin" },
      {
        name: "description",
        content: "Owner-only MongoDB health, encrypted backups and verified restoration.",
      },
      { property: "og:title", content: "Database & Backup Manager — Yonic Forward Pro Admin" },
      {
        property: "og:description",
        content: "Inspect MongoDB collections and manage encrypted backups safely.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: DatabasePage,
});
const Box = ({
  title,
  icon,
  children,
}: {
  title: string;
  icon: ReactNode;
  children: ReactNode;
}) => (
  <section className="glass min-w-0 rounded-xl p-3">
    <h2 className="mb-2 flex items-center gap-2 font-bold">
      {icon}
      {title}
    </h2>
    {children}
  </section>
);
const field =
  "w-full min-w-0 rounded-md border border-border bg-input p-2 text-sm outline-hidden focus:border-primary";
const fmt = (v?: string | null) => (v ? new Date(v).toLocaleString() : "Unavailable");
function Settings({
  initial,
  disabled,
  onSave,
}: {
  initial: BackupSettings;
  disabled: boolean;
  onSave: (s: BackupSettings) => void;
}) {
  const [s, set] = useState(initial);
  return (
    <div className="grid gap-2 text-sm">
      <label className="flex justify-between gap-2">
        Automatic Backup
        <input
          type="checkbox"
          role="switch"
          checked={s.enabled}
          disabled={disabled}
          onChange={(e) => set({ ...s, enabled: e.target.checked })}
        />
      </label>
      <label>
        Frequency
        <select
          className={field}
          value={s.frequency}
          onChange={(e) => set({ ...s, frequency: e.target.value as BackupSettings["frequency"] })}
        >
          {["Daily", "Weekly", "Monthly"].map((v) => (
            <option key={v}>{v}</option>
          ))}
        </select>
      </label>
      <label>
        Retention Days
        <input
          className={field}
          type="number"
          min={7}
          max={365}
          value={s.retentionDays}
          onChange={(e) => set({ ...s, retentionDays: Number(e.target.value) })}
        />
      </label>
      <label>
        Backup Time
        <input
          className={field}
          type="time"
          value={s.time}
          onChange={(e) => set({ ...s, time: e.target.value })}
        />
      </label>
      <label>
        Timezone
        <input
          className={field}
          value={s.timezone}
          onChange={(e) => set({ ...s, timezone: e.target.value })}
        />
      </label>
      <p>Storage Provider: MongoDB Atlas</p>
      <p>Encryption: AES-256-GCM · Required</p>
      <label className="flex justify-between gap-2">
        Backup Notifications
        <input
          type="checkbox"
          checked={s.notifications}
          onChange={(e) => set({ ...s, notifications: e.target.checked })}
        />
      </label>
      <Button disabled={disabled} className="btn-glow" onClick={() => onSave(s)}>
        <Save />
        Save Settings
      </Button>
    </div>
  );
}
function DatabasePage() {
  const qc = useQueryClient(),
    q = useQuery({
      queryKey: ["owner-database"],
      queryFn: () => apiFetch<DatabaseDashboard>("/api/admin/database"),
      retry: false,
      refetchInterval: 15000,
    });
  const data = q.data;
  const [col, setCol] = useState(""),
    [search, setSearch] = useState(""),
    [notice, setNotice] = useState(""),
    [busy, setBusy] = useState(false),
    [selected, setSelected] = useState<{ id: string; action: "restore" | "delete" } | null>(null),
    [confirmation, setConfirmation] = useState(""),
    [preview, setPreview] = useState<RestorePreview | null>(null),
    [link, setLink] = useState<{ url: string; until: number } | null>(null);
  const collection = data?.collections.find((c) => c.name === col) ?? data?.collections[0];
  useEffect(() => {
    if (!link) return;
    const timer = setTimeout(() => setLink(null), Math.max(0, link.until - Date.now()));
    return () => { clearTimeout(timer); URL.revokeObjectURL(link.url); };
  }, [link]);
  async function action(body: Record<string, unknown>) {
    setBusy(true);
    setNotice("");
    setLink(null);
    try {
      if (body["action"] === "download") {
        const blob = await apiFetch<Blob>("/api/admin/database", {
          method: "POST", headers: { accept: "application/octet-stream" }, body: JSON.stringify(body),
        });
        setLink({ url: URL.createObjectURL(blob), until: Date.now() + 60000 });
        setNotice("Validated encrypted backup ready. Download within 60 seconds.");
        return;
      }
      const result = await apiFetch<Record<string, unknown>>("/api/admin/database", {
        method: "POST",
        body: JSON.stringify(body),
      });
      if (body["action"] === "verify") {
        setPreview(result as unknown as RestorePreview);
        setNotice("Integrity verified. Review the restoration details.");
      } else {
        setNotice(`${String(result["status"] ?? "Saved")}.`);
        setSelected(null);
        setPreview(null);
        setConfirmation("");
      }
      await qc.invalidateQueries({ queryKey: ["owner-database"] });
    } catch (e) {
      setNotice(e instanceof Error ? e.message : "Operation failed");
    } finally {
      setBusy(false);
    }
  }
  async function save(s: BackupSettings) {
    setBusy(true);
    try {
      await apiFetch("/api/admin/database", { method: "PUT", body: JSON.stringify(s) });
      setNotice("Backup settings saved.");
      await qc.invalidateQueries({ queryKey: ["owner-database"] });
    } catch (e) {
      setNotice(e instanceof Error ? e.message : "Settings could not be saved");
    } finally {
      setBusy(false);
    }
  }
  return (
    <AdminShell>
      <section className="glass flex flex-wrap items-center gap-4 rounded-xl border-primary p-4">
        <Database className="size-14 shrink-0 text-success" />
        <div className="min-w-0 flex-1">
          <h1 className="text-2xl font-extrabold italic">Database & Backup Manager</h1>
          <p className="text-sm text-muted-foreground">
            Manage, back up and safely restore your Mini App data.
          </p>
        </div>
      </section>
      {q.error && (
        <p
          role="alert"
          className="flex items-start gap-2 rounded-lg border border-gold/60 p-2 text-xs text-gold"
        >
          <AlertTriangle className="size-4 shrink-0" />
          {q.error.message}
        </p>
      )}
      {q.isPending && <p role="status">Checking database access…</p>}
      {data && !data.storageConfigured && (
        <p className="rounded-lg border border-gold/60 p-2 text-xs text-gold">
          Backup encryption is not configured. Backup actions are unavailable.
        </p>
      )}
      {notice && (
        <p role="status" className="break-words rounded-lg border border-primary p-2 text-sm">
          {notice}
        </p>
      )}
      {link && Date.now() < link.until && (
        <Button asChild className="btn-glow">
          <a href={link.url} rel="noreferrer" download="yonic-backup.ybk">
            <Download />
            Download Encrypted Backup
          </a>
        </Button>
      )}
      <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
        {[
          ["Connection", data?.connection ?? "Unavailable"],
          ["Collections", data?.totalCollections ?? "—"],
          ["Documents", data?.totalDocuments ?? "—"],
          [
            "Storage used",
            data?.storageBytes != null
              ? `${(data.storageBytes / 1048576).toFixed(2)} MiB`
              : "Unavailable",
          ],
          ["Database", data?.database ?? "Unavailable"],
          ["Last Backup", fmt(data?.lastBackup)],
          ["Backup Status", data?.backupStatus ?? "Unavailable"],
          ["Database Health", data?.health ?? "Unavailable"],
        ].map(([l, v]) => (
          <div key={l} className="glass min-w-0 rounded-xl p-3">
            <p className="text-xs text-muted-foreground">{l}</p>
            <p className="break-words text-lg font-extrabold">{v}</p>
          </div>
        ))}
      </div>
      <div className="grid gap-3 xl:grid-cols-[minmax(0,220px)_minmax(0,1fr)]">
        <Box title="Collections" icon={<Database className="size-5" />}>
          <input
            aria-label="Search collections"
            className={`${field} mb-2`}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search collections"
          />
          <ul className="max-h-96 space-y-1 overflow-y-auto">
            {data?.collections
              .filter((c) => c.name.toLowerCase().includes(search.toLowerCase()))
              .map((c) => (
                <li key={c.name}>
                  <Button
                    variant="ghost"
                    onClick={() => setCol(c.name)}
                    className={`h-auto w-full justify-between gap-2 whitespace-normal px-2 py-1.5 ${collection?.name === c.name ? "btn-glow" : "glass"}`}
                  >
                    <span className="min-w-0 break-all text-left">{c.name}</span>
                    <span>{c.count}</span>
                  </Button>
                </li>
              ))}
          </ul>
        </Box>
        <Box
          title={`Collection: ${collection?.name ?? "Unavailable"}`}
          icon={<Database className="size-5" />}
        >
          {collection ? (
            <>
              <p className="mb-2 text-sm">
                Documents: {collection.count} · Validator:{" "}
                {collection.validator ? "Present" : "None"}
              </p>
              <h3 className="font-bold">Indexes</h3>
              <ul className="space-y-2 text-sm">
                {collection.indexes.map((i, n) => (
                  <li key={i.name ?? n} className="break-all border-b border-border py-2">
                    <p>
                      {i.name} {i.unique ? "· Unique" : ""}
                    </p>
                    <code>{JSON.stringify(i.key)}</code>
                    {i.expireAfterSeconds !== null && <p>Expiry: {i.expireAfterSeconds} seconds</p>}
                  </li>
                ))}
              </ul>
            </>
          ) : (
            <p className="text-sm text-muted-foreground">Collection details unavailable.</p>
          )}
        </Box>
      </div>
      <div className="grid gap-3 lg:grid-cols-2 xl:grid-cols-3">
        <Box title="Backups" icon={<HardDriveDownload className="size-5" />}>
          <Button
            disabled={!data?.storageConfigured || busy}
            className="btn-glow mb-3 w-full"
            onClick={() => void action({ action: "create", idempotencyKey: crypto.randomUUID() })}
          >
            <HardDriveDownload />
            Create Manual Backup
          </Button>
          {data && (
            <Settings
              key={JSON.stringify(data.settings)}
              initial={data.settings}
              disabled={busy}
              onSave={(s) => void save(s)}
            />
          )}
          <p className="mt-2 text-xs text-muted-foreground">Next Backup: {fmt(data?.nextRun)}</p>
        </Box>
        <Box title="Backup History & Restore" icon={<History className="size-5" />}>
          <ul className="max-h-[600px] space-y-3 overflow-y-auto text-sm">
            {data?.backups.map((b) => (
              <li key={b._id} className="border-b border-border pb-3">
                <p>
                  {b.kind ?? "Backup"} · {fmt(b.created_at)}
                </p>
                <p>
                  {b.status}
                  {b.bytes != null ? ` · ${(b.bytes / 1048576).toFixed(2)} MiB` : ""}
                </p>
                {b.error && <p className="text-gold">{b.error}</p>}
                <div className="mt-1 flex flex-wrap gap-1">
                  {[
                    { a: "download", label: "Prepare download", icon: <Download /> },
                    { a: "verify", label: "Verify integrity", icon: <ShieldCheck /> },
                  ].map((v) => (
                    <Button
                      key={v.a}
                      size="icon"
                      variant="ghost"
                      title={v.label}
                      aria-label={`${v.label} ${b._id}`}
                      disabled={busy || b.status !== "Completed"}
                      onClick={() => void action({ action: v.a, id: b._id })}
                    >
                      {v.icon}
                    </Button>
                  ))}
                  <Button
                    size="icon"
                    variant="ghost"
                    aria-label={`Restore ${b._id}`}
                    title="Preview restore"
                    disabled={busy || b.status !== "Completed"}
                    onClick={() => {
                      setSelected({ id: b._id, action: "restore" });
                      setConfirmation("");
                      void action({ action: "verify", id: b._id });
                    }}
                  >
                    <RotateCcw className="text-gold" />
                  </Button>
                  <Button
                    size="icon"
                    variant="ghost"
                    aria-label={`Delete ${b._id}`}
                    title="Delete backup"
                    disabled={busy || b.status !== "Completed"}
                    onClick={() => {
                      setSelected({ id: b._id, action: "delete" });
                      setPreview(null);
                      setConfirmation("");
                    }}
                  >
                    <Trash2 className="text-destructive" />
                  </Button>
                </div>
              </li>
            ))}
          </ul>
          {data && !data.backups.length && <p>No backups yet.</p>}
          {preview && (
            <div className="mt-2 grid gap-2 border border-gold p-2 text-xs">
              <p>Integrity verified · {preview.database}</p>
              <p>
                {preview.collections.length} collections ·{" "}
                {preview.collections.reduce((n, c) => n + c.count, 0)} documents
              </p>
              <p>{preview.warning}</p>
              <p>Preserved: {preview.excluded.join(", ")}</p>
            </div>
          )}
          {selected && (
            <div className="mt-2 grid gap-2 rounded-md border border-gold p-2 text-xs">
              <p>
                {selected.action === "restore"
                  ? "Current application data will be replaced in one transaction after a verified safety backup. Unscheduled maintenance must be enabled."
                  : "This backup file will be permanently deleted."}
              </p>
              <label>
                Type {selected.action.toUpperCase()} {selected.id}
                <input
                  aria-label="Operation confirmation"
                  className={field}
                  value={confirmation}
                  onChange={(e) => setConfirmation(e.target.value)}
                />
              </label>
              <Button
                variant="destructive"
                disabled={
                  busy ||
                  confirmation !== `${selected.action.toUpperCase()} ${selected.id}` ||
                  (selected.action === "restore" && preview?.backup_id !== selected.id)
                }
                onClick={() =>
                  void action({
                    action: selected.action,
                    id: selected.id,
                    confirmation,
                    idempotencyKey: crypto.randomUUID(),
                  })
                }
              >
                Confirm {selected.action}
              </Button>
              <Button
                variant="ghost"
                onClick={() => {
                  setSelected(null);
                  setPreview(null);
                }}
              >
                Cancel
              </Button>
            </div>
          )}
        </Box>
        <Box title="Health & Monitoring" icon={<Activity className="size-5" />}>
          <ul className="mb-3 space-y-2 break-words text-sm">
            <li>Connectivity: {data?.connection ?? "Unavailable"}</li>
            <li>Response Time: {data ? `${data.responseMs} ms` : "Unavailable"}</li>
            <li>Connection Pool: {data?.poolHealth ?? "Unavailable"}</li>
            <li>Recorded API Errors: {data?.failedOperations ?? "Unavailable"}</li>
            <li>Backup Failures: {data?.backupFailures ?? "Unavailable"}</li>
            <li>Last Database Error: {data?.lastDatabaseError ?? "No recorded reading"}</li>
            {data?.storageError && <li className="text-gold">{data.storageError}</li>}
          </ul>
          <Button
            variant="outline"
            className="w-full"
            disabled={q.isFetching}
            onClick={() => void q.refetch()}
          >
            <RefreshCw />
            Run Health Check
          </Button>
          <h3 className="mt-4 font-bold">Backup Jobs</h3>
          <ul className="space-y-2 text-xs">
            {data?.jobs.map((j) => (
              <li key={j._id} className="border-b border-border py-2">
                {j.kind} · {j.status} · Attempt {j.attempts}
                {j.error && <p className="text-gold">{j.error}</p>}
                {j.status === "Failed" && j.kind === "Backup" && (
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={busy}
                    onClick={() => void action({ action: "retry", id: j._id })}
                  >
                    <RotateCcw />
                    Retry
                  </Button>
                )}
              </li>
            ))}
          </ul>
        </Box>
      </div>
      <Box title="Restore History" icon={<History className="size-5" />}>
        <ul className="space-y-2 text-sm">
          {data?.restores.map((r) => (
            <li key={r._id} className="break-all border-b border-border py-2">
              {fmt(r.created_at)} · {r.status}
              <p>Backup: {r.backup_id}</p>
              {r.safety_backup_id && <p>Safety Backup: {r.safety_backup_id}</p>}
            </li>
          ))}
        </ul>
        {data && !data.restores.length && <p className="text-sm">No restorations recorded.</p>}
      </Box>
    </AdminShell>
  );
}
