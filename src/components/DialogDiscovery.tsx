import { Link } from '@tanstack/react-router';
import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { RefreshCw, ChevronLeft, ChevronRight } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { apiFetch } from '@/lib/api-client';
import type { DiscoveryList } from '@/lib/backend/dialog-discovery';

export function DialogDiscovery({ owner = false }: { owner?: boolean }) {
  const [accountId, setAccountId] = useState('');
  const [page, setPage] = useState(1);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const client = useQueryClient();
  const path = `/api/${owner ? 'admin' : 'me'}/groups/discovery`;
  const query = useQuery({ queryKey: ['dialog-discovery', owner, accountId, page], queryFn: () => apiFetch<DiscoveryList>(`${path}?page=${page}&limit=25${accountId ? `&account_id=${accountId}` : ''}`), refetchInterval: 1000, retry: false });
  const data = query.data;
  const selected = data?.accounts.find(a => a.account_id === accountId);
  const statuses = accountId ? data?.accounts.filter(a => a.account_id === accountId) : data?.accounts;
  const sync = async () => {
    if (!selected) return;
    setBusy(true); setError('');
    try { await apiFetch(path, { method: 'POST', body: JSON.stringify({ account_id: selected.account_id }) }); await client.invalidateQueries({ queryKey: ['dialog-discovery'] }); }
    catch (e) { setError(e instanceof Error ? e.message : 'Sync request failed'); }
    finally { setBusy(false); }
  };
  return <section aria-label="Telegram account discovery" className="min-w-0 space-y-3 border-y border-border py-3">
    <div className="flex flex-wrap items-center gap-2">
      <h2 className="mr-auto text-base font-semibold">Account Groups & Channels</h2>
      <select aria-label="Discovery account" value={accountId} onChange={e => { setAccountId(e.target.value); setPage(1); }} className="max-w-full min-w-0 rounded-md border border-border bg-input p-2 text-sm">
        <option value="">All accounts</option>{data?.accounts.map(a => <option key={a.account_id} value={a.account_id}>{a.label} · {a.connection_status}</option>)}
      </select>
      <Button variant="outline" size="sm" disabled={busy || !selected || selected.connection_status !== 'connected' || ['queued', 'running', 'retry'].includes(selected.status)} onClick={() => void sync()}><RefreshCw className={busy ? 'animate-spin motion-reduce:animate-none' : ''} />Sync Now</Button>
    </div>
    {(error || query.error) && <p role="alert" className="break-words text-sm text-destructive">{error || query.error?.message}</p>}
    {query.isPending && <p role="status" className="text-sm text-muted-foreground">Loading discovery status…</p>}
    {statuses?.map(a => <div key={a.account_id} role="status" className="space-y-1 border-l-2 border-primary pl-3 text-xs">
      <p className="break-words font-semibold">{a.label} · {a.status === 'completed' && !a.pagination_complete ? 'incomplete' : a.status.replaceAll('_', ' ')} · {a.pages} pages processed</p>
      <p>Discovered {a.discovered} · Synced {a.synced} · Failed {a.failed}</p>
      <p className="text-muted-foreground">Last sync: {a.last_synced_at ? new Date(a.last_synced_at).toLocaleString() : 'Never'}{a.next_sync_at && ` · Next: ${new Date(a.next_sync_at).toLocaleString()}`}</p>
      {a.error && <p className="break-words text-destructive">{a.error}{a.status === 'retry' && a.next_attempt_at && ` · Retry: ${new Date(a.next_attempt_at).toLocaleString()}`}</p>}
    </div>)}
    {data && (!data.accounts.length || !data.accounts.some(a => a.connection_status === 'connected')) && <p className="text-sm text-muted-foreground">Connect the same Telegram account you used to open this Mini App before scanning. <Link to="/accounts" className="text-primary underline">Connect Telegram account</Link></p>}
    <div className="divide-y divide-border">{data?.items.map(d => <div key={d.id} className="min-w-0 py-2 text-xs">
      <p className="break-words text-sm font-semibold">{d.title}</p>
      <p className="break-words text-muted-foreground">{d.username ? `@${d.username} · ` : ''}{d.telegram_chat_id} · {d.type} · {d.access_status.replaceAll('_', ' ')}</p>
      <p className="break-words text-muted-foreground">{data.accounts.find(a => a.account_id === d.account_id)?.label ?? d.account_id} · {d.last_synced_at ? new Date(d.last_synced_at).toLocaleString() : 'Never synced'}</p>
    </div>)}</div>
    {data && data.total > 0 && <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
      <span>{data.total} records · Page {data.page} / {data.pages}</span><div className="flex gap-1"><Button variant="ghost" size="icon" aria-label="Previous discovered groups" disabled={page <= 1} onClick={() => setPage(p => p - 1)}><ChevronLeft /></Button><Button variant="ghost" size="icon" aria-label="Next discovered groups" disabled={page >= data.pages} onClick={() => setPage(p => p + 1)}><ChevronRight /></Button></div>
    </div>}
  </section>;
}