import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import QRCode from 'qrcode';
import { apiFetch } from '@/lib/api-client';
import type { AccountJob } from '@/lib/accounts-client';
import { Button } from '@/components/ui/button';
import { X, ShieldCheck } from 'lucide-react';
export function AccountAuthorization({ jobId, onClose }: { jobId: string; onClose: () => void }) {
 const [image, setImage] = useState(''), [password, setPassword] = useState(''), [error, setError] = useState(''), [busy, setBusy] = useState(false);
 const qc = useQueryClient();
 const [stuck, setStuck] = useState(false), [code, setCode] = useState('');
 const job = useQuery({ queryKey: ['account-job', jobId], queryFn: () => apiFetch<AccountJob>(`/api/me/account-jobs/${jobId}`), retry: false, refetchInterval: q => ['completed', 'failed'].includes(q.state.data?.status ?? '') ? false : 600 });
 const url = job.data?.qr_url;
 useEffect(() => { let active = true; setImage(''); if (url?.startsWith('tg://login?token=')) void QRCode.toDataURL(url, { width: 224, margin: 2 }).then(data => { if (active) setImage(data); }); return () => { active = false; }; }, [url]);
 useEffect(() => { if (job.data?.status === 'completed') void qc.invalidateQueries({ queryKey: ['accounts'] }); }, [job.data?.status, qc]);
 useEffect(() => { setStuck(false); const t = setTimeout(() => setStuck(true), 20000); return () => clearTimeout(t); }, [jobId]);
 return <section role="dialog" aria-label="Telegram account authorization" className="space-y-3 border-y border-primary py-3">
   <div className="flex items-center justify-between gap-2"><h2 className="flex items-center gap-2 font-bold"><ShieldCheck className="size-5" />Telegram Authorization</h2><Button size="icon" variant="ghost" aria-label="Close authorization" onClick={onClose}><X /></Button></div>
   <p role="status" className="text-sm">{job.data?.status === 'completed' ? 'Telegram account operation completed' : job.data?.status === 'queued' ? 'Waiting for the Telegram worker' : job.data?.status === 'qr' ? 'Scan with Telegram → Settings → Devices → Link Desktop Device' : job.data?.status === 'code_required' ? 'Enter the login code Telegram just sent you' : job.data?.status === 'running' ? 'Connecting to Telegram…' : job.data?.status === 'password_required' ? 'Telegram requires your two-step verification password' : job.data?.status ?? 'Loading authorization request'}</p>
   {stuck && job.data?.status === 'queued' && <p role="alert" className="break-words text-sm text-gold">The Telegram worker has not picked up this login yet. Check that the worker service is running and has TELEGRAM_API_ID, TELEGRAM_API_HASH and ACCOUNT_SESSION_KEY set, then redeploy it.</p>}
   {image && <img src={image} width={224} height={224} className="mx-auto max-w-full" alt="Telegram login QR code" />}
   {job.data?.status === 'code_required' && <form className="space-y-2" onSubmit={e => { e.preventDefault(); setBusy(true); const value = code.trim(); setCode(''); void apiFetch(`/api/me/account-jobs/${jobId}`, { method: 'POST', body: JSON.stringify({ code: value }) }).then(() => setError('')).catch(e => setError(e instanceof Error ? e.message : 'Code was not accepted')).finally(() => setBusy(false)); }}><input aria-label="Telegram login code" inputMode="numeric" autoComplete="one-time-code" placeholder="12345" value={code} onChange={e => setCode(e.target.value.replace(/\D/g, ''))} required maxLength={8} className="w-full rounded-md border border-border bg-input p-2 text-center text-lg tracking-widest" /><Button disabled={busy} type="submit">Log in</Button></form>}
   {job.data?.status === 'password_required' && <form className="space-y-2" onSubmit={e => { e.preventDefault(); setBusy(true); const value = password; setPassword(''); void apiFetch(`/api/me/account-jobs/${jobId}`, { method: 'POST', body: JSON.stringify({ password: value }) }).then(() => setError('')).catch(e => setError(e instanceof Error ? e.message : 'Verification failed')).finally(() => setBusy(false)); }}><input aria-label="Telegram two-step verification password" type="password" autoComplete="off" value={password} onChange={e => setPassword(e.target.value)} required maxLength={256} className="w-full rounded-md border border-border bg-input p-2" /><Button disabled={busy} type="submit">Verify with Telegram</Button></form>}
   {(error || job.error || job.data?.error) && <p role="alert" className="break-words text-sm text-destructive">{error || (job.error instanceof Error ? job.error.message : '') || job.data?.error}</p>}
 </section>;
}
